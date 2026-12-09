/** SmartCBT — Exams API handlers (server-side only) */
import { randomUUID } from "node:crypto";
import { getDbType, isMySqlLike } from "../db.js";
import { query, queryOne, addRoute, json, jsonPaged, likeParam, parsePagedRequest, type AuthenticatedRequest } from "./utils.js";
import { NOT_OWNER, isAdminCaller, requireStaff } from "./ownership.js";
import { ensureResultsPublishedColumn, ensureRetakeSchema } from "./schema.js";
import { recordAuditLog } from "./audit.js";

const EXAM_STATUSES = ["draft", "published", "archived"] as const;

/** Same charset as the token endpoints (no look-alike characters). */
function generateTokenValue(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 6 }, () =>
    chars[Math.floor(Math.random() * chars.length)]
  ).join("");
}

function parseValidDate(value: any): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

/** Convert any date-ish input to a timestamp string compatible with both
 * PostgreSQL TIMESTAMPTZ (ISO UTC) and MySQL/MariaDB TIMESTAMP (`YYYY-MM-DD HH:MM:SS`). */
function toSqlTimestamp(value: any): string | null {
  const d = parseValidDate(value);
  if (!d) return null;
  if (isMySqlLike(getDbType())) {
    return d.toISOString().slice(0, 19).replace("T", " ");
  }
  return d.toISOString();
}

function normalizeClassIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
    }
  }
  return Array.from(seen);
}

function isInvalidUuidError(err: any): boolean {
  return err?.code === "22P02" || /invalid input syntax for type uuid/i.test(String(err?.message || ""));
}

function isMissingColumnError(err: any): boolean {
  const code = String(err?.code || "");
  const msg = String(err?.message || "");
  return (
    code === "42703" ||
    code === "ER_BAD_FIELD_ERROR" ||
    /column .* does not exist|unknown column/i.test(msg)
  );
}

// GET /api/exams
addRoute("GET", /^\/api\/exams$/, async (req, res) => {
  await ensureResultsPublishedColumn();
  await ensureRetakeSchema();
  // Optional server-side paging/sorting/search:
  //   ?page=1&pageSize=25&sort=start|title|subject|status|teacher&dir=desc&search=uts
  // Without those parameters the legacy bare-array response is returned.
  const paged = parsePagedRequest(req, {
    sortable: {
      start: "e.start_time",
      startTime: "e.start_time",
      created: "e.created_at",
      title: "e.title",
      subject: "s.subject_name",
      status: "e.status",
      teacher: "u.full_name",
      duration: "e.duration_minutes",
    },
    defaultOrderBy: "e.start_time DESC, e.created_at DESC",
    defaultSort: "start",
    defaultDir: "desc",
  });

  const conditions: string[] = [];
  const params: any[] = [];
  if (paged.search) {
    params.push(likeParam(paged.search.toLowerCase()));
    const n = params.length;
    conditions.push(
      `(LOWER(e.title) LIKE $${n} OR LOWER(s.subject_name) LIKE $${n} OR LOWER(u.full_name) LIKE $${n} OR LOWER(qb.title) LIKE $${n})`,
    );
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const order = paged.orderBy ?? "e.start_time DESC, e.created_at DESC";

  const fromJoins = `
    FROM exams e
    JOIN users u ON u.id = e.created_by
    JOIN question_banks qb ON qb.id = e.bank_id
    JOIN subjects s ON s.id = qb.subject_id
    LEFT JOIN classes c ON c.id = (
      SELECT eca.class_id FROM exam_class_assignments eca WHERE eca.exam_id = e.id LIMIT 1
    )
    LEFT JOIN (
      SELECT exam_id, COUNT(*) as assigned_count FROM exam_class_assignments GROUP BY exam_id
    ) ebc ON ebc.exam_id = e.id
    LEFT JOIN (
      SELECT exam_id, COUNT(*) as total_students,
             COUNT(*) FILTER (WHERE status = 'completed') as completed_students
      FROM student_sessions GROUP BY exam_id
    ) ss ON ss.exam_id = e.id
    LEFT JOIN (
      SELECT bank_id, COUNT(*) as total_questions FROM questions GROUP BY bank_id
    ) ffb ON ffb.bank_id = e.bank_id
    LEFT JOIN (
      SELECT exam_id, COUNT(*) as pending_retakes FROM exam_retake_requests WHERE status = 'pending' GROUP BY exam_id
    ) rr ON rr.exam_id = e.id
  `;

  const select = `
    SELECT
      e.id, e.title, e.duration_minutes, e.start_time, e.end_time,
      e.dynamic_token, e.is_token_active, e.randomize_questions,
      e.randomize_options, e.seb_required, COALESCE(e.results_published, TRUE) as results_published,
      COALESCE(e.passing_score, 75) as passing_score,
      e.status, e.created_at,
      e.bank_id, e.created_by,
      u.full_name as teacher_name,
      s.subject_name, s.subject_code,
      qb.title as bank_title,
      c.class_name,
      COALESCE(ebc.assigned_count, 0) as assigned_classes,
      COALESCE(ss.total_students, 0) as total_students,
      COALESCE(ss.completed_students, 0) as completed_students,
      COALESCE(ffb.total_questions, 0) as question_count,
      COALESCE(rr.pending_retakes, 0) as pending_retakes
    ${fromJoins}
    ${where}
    ORDER BY ${order}
  `;

  if (!paged.requested) {
    json(res, await query(select, params));
    return;
  }

  params.push(paged.pageSize, paged.offset);
  const rows = await query(`${select} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  const countRow = await queryOne<{ count: string | number }>(
    `SELECT COUNT(*) AS count
     FROM exams e
     JOIN users u ON u.id = e.created_by
     JOIN question_banks qb ON qb.id = e.bank_id
     JOIN subjects s ON s.id = qb.subject_id
     ${where}`,
    params.slice(0, conditions.length),
  );
  jsonPaged(res, rows, Number(countRow?.count ?? rows.length), paged);
});

// GET /api/exams/active — exams inside their start/end window.
// `fetchActiveExams()` in api.ts calls this path; previously no route matched
// it (only GET /api/exams and GET /api/exam/:id existed), so the dashboard's
// "Active Exams" panel silently stayed empty.
addRoute("GET", /^\/api\/exams\/active$/, async (_req, res) => {
  const rows = await query(`
    SELECT
      e.id, e.title, u.full_name as teacher,
      e.start_time, e.end_time, e.duration_minutes,
      c.class_name, c.grade_level,
      COALESCE((SELECT COUNT(*) FROM student_sessions s
        WHERE s.exam_id = e.id AND s.status IN ('in_progress','completed')), 0) as student_count,
      COALESCE((SELECT COUNT(*) FROM student_sessions s
        WHERE s.exam_id = e.id AND s.status = 'completed'), 0) as completed,
      COALESCE((SELECT COUNT(*) FROM student_answers sa
        JOIN student_sessions s2 ON s2.id = sa.session_id
        WHERE s2.exam_id = e.id AND sa.is_flagged = TRUE), 0) as flagged
    FROM exams e
    JOIN exam_class_assignments eca ON eca.exam_id = e.id
    JOIN users u ON u.id = e.created_by
    JOIN classes c ON c.id = eca.class_id
    WHERE e.status = 'published' AND e.end_time > NOW()
    ORDER BY e.start_time DESC
  `);
  json(res, rows);
});

// GET /api/exams/:id — alias of GET /api/exam/:id.
// `fetchExam(id)` in api.ts calls /api/exams/<id> (plural); it used to match no
// route at all, so editing an exam in the wizard failed silently. Registered
// AFTER /api/exams/active so the literal "active" is never treated as an id.
addRoute("GET", /^\/api\/exams\/(?!active$)[^/]+$/, async (req, res) => {
  await ensureResultsPublishedColumn();
  await ensureRetakeSchema();
  const examId = req.url.split("?")[0].match(/^\/api\/exams\/([^/]+)$/)![1];
  let exam: any = null;
  try {
    exam = await queryOne(
      `SELECT e.*, COALESCE(e.passing_score, 75) as passing_score, u.full_name as teacher_name,
              s.subject_name, qb.title as bank_title,
              (SELECT COUNT(*) FROM questions WHERE bank_id = e.bank_id) as question_count
       FROM exams e
       JOIN users u ON u.id = e.created_by
       JOIN question_banks qb ON qb.id = e.bank_id
       JOIN subjects s ON s.id = qb.subject_id
       WHERE e.id = $1`,
      [examId]
    );
  } catch (err) {
    if (isInvalidUuidError(err)) return json(res, { error: "Exam not found" }, 404);
    throw err;
  }
  if (!exam) return json(res, { error: "Exam not found" }, 404);

  const questions = await query(`SELECT * FROM questions WHERE bank_id = $1 ORDER BY created_at`, [
    exam.bank_id,
  ]);
  const assignments = await query(
    `SELECT class_id FROM exam_class_assignments WHERE exam_id = $1 ORDER BY class_id`,
    [examId]
  );
  json(res, { exam, questions, classIds: assignments.map((a) => Number(a.class_id)) });
});

// GET /api/exam/:id
addRoute("GET", /^\/api\/exam\/[^/]+$/, async (req, res) => {
  await ensureResultsPublishedColumn();
  await ensureRetakeSchema();
  const examId = req.url.split("?")[0].match(/^\/api\/exam\/([^/]+)$/)![1];
  const exam = await queryOne(
    `SELECT e.*, COALESCE(e.passing_score, 75) as passing_score, u.full_name as teacher_name,
            s.subject_name, qb.title as bank_title,
            (SELECT COUNT(*) FROM questions WHERE bank_id = e.bank_id) as question_count
     FROM exams e
     JOIN users u ON u.id = e.created_by
     JOIN question_banks qb ON qb.id = e.bank_id
     JOIN subjects s ON s.id = qb.subject_id
     WHERE e.id = $1`,
    [examId]
  );
  if (!exam) return json(res, { error: "Exam not found" }, 404);

  const questions = await query(`SELECT * FROM questions WHERE bank_id = $1 ORDER BY created_at`, [
    exam.bank_id,
  ]);
  // Assigned classes (needed by the exam wizard when editing an exam).
  const assignments = await query(
    `SELECT class_id FROM exam_class_assignments WHERE exam_id = $1 ORDER BY class_id`,
    [examId]
  );
  json(res, { exam, questions, classIds: assignments.map((a) => Number(a.class_id)) });
});

// ── Exam mutations (CRUD) ──────────────────────────────────────────────

// POST /api/exams — create a new exam (+ class assignments + optional token)
addRoute("POST", /^\/api\/exams$/, async (req: AuthenticatedRequest, res, body) => {
  if (!requireStaff(req, res)) return;
  await ensureResultsPublishedColumn();
  await ensureRetakeSchema();
  const caller = req.authUser!;
  const payload = body && typeof body === "object" ? body : {};
  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  const bankId = typeof payload.bankId === "string" ? payload.bankId.trim() : "";
  // Derive exam creator from session for teachers; admins may specify createdBy (or default to self).
  const createdBy = isAdminCaller(caller)
    ? (typeof payload.createdBy === "string" && payload.createdBy.trim() ? payload.createdBy.trim() : caller.id)
    : caller.id;
  const duration = Number(payload.durationMinutes);
  const startDate = parseValidDate(payload.startTime);
  const endDate = parseValidDate(payload.endTime);
  const startTime = startDate ? toSqlTimestamp(startDate) : null;
  const endTime = endDate ? toSqlTimestamp(endDate) : null;
  const classIds = normalizeClassIds(payload.classIds);
  const status = EXAM_STATUSES.includes(payload.status) ? payload.status : "draft";
  const resultsPublished = payload.resultsPublished !== undefined ? Boolean(payload.resultsPublished) : true;
  const passingRaw = payload.passingScore ?? payload.passing_score;
  const passingParsed =
    passingRaw !== undefined && passingRaw !== null && passingRaw !== "" ? Number(passingRaw) : 75;
  const passingScore = Number.isFinite(passingParsed) ? Math.max(0, Math.min(100, Math.round(passingParsed))) : 75;

  if (!title) return json(res, { error: "title is required" }, 400);
  if (title.length > 200) return json(res, { error: "Judul ujian maksimal 200 karakter" }, 400);
  if (!bankId) return json(res, { error: "bankId is required" }, 400);
  if (!createdBy) return json(res, { error: "createdBy is required" }, 400);
  if (!Number.isFinite(duration) || Math.round(duration) <= 0 || Math.round(duration) > 10080) {
    return json(res, { error: "durationMinutes must be between 1 and 10080" }, 400);
  }
  if (!startDate || !endDate || !startTime || !endTime) {
    return json(res, { error: "startTime and endTime are required" }, 400);
  }
  if (endDate.getTime() <= startDate.getTime()) {
    return json(res, { error: "endTime must be after startTime" }, 400);
  }

  let bank: any = null;
  try {
    bank = await queryOne(`SELECT id FROM question_banks WHERE id = $1`, [bankId]);
  } catch (err) {
    if (isInvalidUuidError(err)) return json(res, { error: "Question bank not found" }, 404);
    throw err;
  }
  if (!bank) return json(res, { error: "Question bank not found" }, 404);
  let teacher: any = null;
  try {
    teacher = await queryOne(`SELECT id FROM users WHERE id = $1`, [createdBy]);
  } catch (err) {
    if (isInvalidUuidError(err)) return json(res, { error: "Teacher (createdBy) not found" }, 404);
    throw err;
  }
  if (!teacher) return json(res, { error: "Teacher (createdBy) not found" }, 404);
  if (classIds.length > 0) {
    const classRows = await query(`SELECT id FROM classes`);
    const valid = new Set(classRows.map((r) => Number(r.id)));
    const invalid = classIds.filter((c: number) => !valid.has(c));
    if (invalid.length > 0) {
      return json(res, { error: `Unknown class id(s): ${invalid.join(", ")}` }, 400);
    }
  }

  const token = payload.generateToken ? generateTokenValue() : null;
  const randomizeQuestions = !!payload.randomizeQuestions;
  const randomizeOptions = !!payload.randomizeOptions;
  const sebRequired = !!payload.sebRequired;
  const id = randomUUID();
  await query(
    `INSERT INTO exams
       (id, title, bank_id, created_by, duration_minutes, start_time, end_time,
        dynamic_token, is_token_active, randomize_questions, randomize_options,
        seb_required, results_published, passing_score, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      id,
      title,
      bankId,
      createdBy,
      Math.round(duration),
      startTime,
      endTime,
      token,
      !!token,
      randomizeQuestions,
      randomizeOptions,
      sebRequired,
      resultsPublished,
      passingScore,
      status,
    ]
  );
  for (const classId of classIds) {
    await query(`INSERT INTO exam_class_assignments (exam_id, class_id) VALUES ($1, $2)`, [
      id,
      classId,
    ]);
  }
  const exam = await queryOne(`SELECT * FROM exams WHERE id = $1`, [id]);
  await recordAuditLog({
    req,
    action: "exam.create",
    entityType: "exam",
    entityId: id,
    summary: `Membuat ujian "${title}" (${status})`,
    metadata: { title, bankId, status, classIds, sebRequired, resultsPublished },
  });
  json(res, { exam }, 201);
});

// PUT /api/exams/:id — update an exam (fields, status/archive, assignments, token)
addRoute("PUT", /^\/api\/exams\/[^/]+$/, async (req: AuthenticatedRequest, res, body) => {
  if (!requireStaff(req, res)) return;
  await ensureResultsPublishedColumn();
  await ensureRetakeSchema();
  const caller = req.authUser!;
  const payload = body && typeof body === "object" ? body : {};
  const examId = req.url.split("?")[0].match(/^\/api\/exams\/([^/]+)$/)![1];

  let existing: any = null;
  try {
    existing = await queryOne(`SELECT * FROM exams WHERE id = $1`, [examId]);
  } catch (err) {
    if (isInvalidUuidError(err)) return json(res, { error: "Exam not found" }, 404);
    throw err;
  }
  if (!existing) return json(res, { error: "Exam not found" }, 404);
  if (!isAdminCaller(caller) && String(existing.created_by) !== String(caller.id)) {
    return json(res, NOT_OWNER.payload, NOT_OWNER.status);
  }

  const title = payload.title !== undefined ? String(payload.title).trim() : String(existing.title);
  if (!title) return json(res, { error: "title cannot be empty" }, 400);
  if (title.length > 200) return json(res, { error: "Judul ujian maksimal 200 karakter" }, 400);

  let bankId = String(existing.bank_id);
  if (payload.bankId !== undefined && String(payload.bankId).trim() !== bankId) {
    const candidateBankId = String(payload.bankId).trim();
    if (!candidateBankId) return json(res, { error: "bankId cannot be empty" }, 400);
    let bank: any = null;
    try {
      bank = await queryOne(`SELECT id FROM question_banks WHERE id = $1`, [candidateBankId]);
    } catch (err) {
      if (isInvalidUuidError(err)) return json(res, { error: "Question bank not found" }, 404);
      throw err;
    }
    if (!bank) return json(res, { error: "Question bank not found" }, 404);
    bankId = candidateBankId;
  }

  const duration =
    payload.durationMinutes !== undefined
      ? Number(payload.durationMinutes)
      : Number(existing.duration_minutes);
  if (!Number.isFinite(duration) || Math.round(duration) <= 0 || Math.round(duration) > 10080) {
    return json(res, { error: "durationMinutes must be between 1 and 10080" }, 400);
  }

  const startDate =
    payload.startTime !== undefined ? parseValidDate(payload.startTime) : parseValidDate(existing.start_time);
  const endDate =
    payload.endTime !== undefined ? parseValidDate(payload.endTime) : parseValidDate(existing.end_time);
  const startTime = startDate ? toSqlTimestamp(startDate) : null;
  const endTime = endDate ? toSqlTimestamp(endDate) : null;
  if (!startDate || !endDate || !startTime || !endTime) {
    return json(res, { error: "startTime and endTime are required" }, 400);
  }
  if (endDate.getTime() <= startDate.getTime()) {
    return json(res, { error: "endTime must be after startTime" }, 400);
  }

  // Pre-validate class assignments BEFORE modifying `exams` or clearing old assignments.
  const hasClassIds = Array.isArray(payload.classIds);
  const nextClassIds = normalizeClassIds(payload.classIds);
  if (hasClassIds && nextClassIds.length > 0) {
    const classRows = await query(`SELECT id FROM classes`);
    const valid = new Set(classRows.map((r) => Number(r.id)));
    const invalid = nextClassIds.filter((c) => !valid.has(c));
    if (invalid.length > 0) {
      return json(res, { error: `Unknown class id(s): ${invalid.join(", ")}` }, 400);
    }
  }

  const status =
    payload.status !== undefined && EXAM_STATUSES.includes(payload.status)
      ? payload.status
      : String(existing.status);
  const resultsPublished =
    payload.resultsPublished !== undefined
      ? Boolean(payload.resultsPublished)
      : existing.results_published !== false && existing.results_published !== 0;

  // Token handling: regenerate → new active token, deactivate → keep value, stop accepting it.
  let token: string | null = existing.dynamic_token
    ? String(existing.dynamic_token).trim().slice(0, 6) || null
    : null;
  let tokenActive = !!existing.is_token_active;
  if (payload.regenerateToken === true) {
    token = generateTokenValue();
    tokenActive = true;
  } else if (payload.deactivateToken === true) {
    tokenActive = false;
  }

  const passingRaw = payload.passingScore ?? payload.passing_score;
  const hasPassingOverride = passingRaw !== undefined && passingRaw !== null && passingRaw !== "";
  const passingParsed = hasPassingOverride ? Number(passingRaw) : Number(existing.passing_score ?? 75);
  const passingScore = Number.isFinite(passingParsed)
    ? Math.max(0, Math.min(100, Math.round(passingParsed)))
    : 75;

  const randomizeQuestions =
    payload.randomizeQuestions !== undefined
      ? !!payload.randomizeQuestions
      : !!existing.randomize_questions;
  const randomizeOptions =
    payload.randomizeOptions !== undefined
      ? !!payload.randomizeOptions
      : !!existing.randomize_options;
  const sebRequired =
    payload.sebRequired !== undefined ? !!payload.sebRequired : !!existing.seb_required;

  try {
    await query(
      `UPDATE exams
          SET title = $1, bank_id = $2, duration_minutes = $3, start_time = $4, end_time = $5,
              dynamic_token = $6, is_token_active = $7, randomize_questions = $8,
              randomize_options = $9, seb_required = $10, results_published = $11,
              passing_score = $12, status = $13
        WHERE id = $14`,
      [
        title,
        bankId,
        Math.round(duration),
        startTime,
        endTime,
        token,
        tokenActive,
        randomizeQuestions,
        randomizeOptions,
        sebRequired,
        resultsPublished,
        passingScore,
        status,
        examId,
      ]
    );
  } catch (err: any) {
    if (isMissingColumnError(err)) {
      // Fallback for databases where restricted DB permissions prevented adding optional columns.
      await query(
        `UPDATE exams
            SET title = $1, bank_id = $2, duration_minutes = $3, start_time = $4, end_time = $5,
                dynamic_token = $6, is_token_active = $7, randomize_questions = $8,
                randomize_options = $9, seb_required = $10, status = $11
          WHERE id = $12`,
        [
          title,
          bankId,
          Math.round(duration),
          startTime,
          endTime,
          token,
          tokenActive,
          randomizeQuestions,
          randomizeOptions,
          sebRequired,
          status,
          examId,
        ]
      );
    } else if (
      err?.code === "23514" ||
      err?.code === "23503" ||
      err?.code === "22001" ||
      err?.code === "22P02" ||
      err?.code === "ER_CHECK_CONSTRAINT_VIOLATED" ||
      err?.code === "ER_NO_REFERENCED_ROW_2" ||
      err?.code === "ER_DATA_TOO_LONG" ||
      err?.errno === 3819 ||
      err?.errno === 1452 ||
      err?.errno === 1406
    ) {
      return json(res, { error: err?.message || "Invalid exam schedule or data" }, 400);
    } else {
      throw err;
    }
  }

  if (hasClassIds) {
    await query(`DELETE FROM exam_class_assignments WHERE exam_id = $1`, [examId]);
    for (const classId of nextClassIds) {
      await query(`INSERT INTO exam_class_assignments (exam_id, class_id) VALUES ($1, $2)`, [
        examId,
        classId,
      ]);
    }
  }

  const exam = await queryOne(`SELECT * FROM exams WHERE id = $1`, [examId]);
  await recordAuditLog({
    req,
    action: status === "archived" && existing.status !== "archived" ? "exam.archive" : "exam.update",
    entityType: "exam",
    entityId: examId,
    summary: `Memperbarui ujian "${title}" (${status})`,
    metadata: {
      title,
      previousStatus: existing.status,
      status,
      resultsPublished,
      regenerateToken: payload.regenerateToken === true,
      deactivateToken: payload.deactivateToken === true,
    },
  });
  json(res, { exam });
});

// DELETE /api/exams/:id — delete an exam (archives are the safer alternative)
addRoute("DELETE", /^\/api\/exams\/[^/]+$/, async (req: AuthenticatedRequest, res) => {
  if (!requireStaff(req, res)) return;
  const caller = req.authUser!;
  const examId = req.url.split("?")[0].match(/^\/api\/exams\/([^/]+)$/)![1];
  const existing = await queryOne<{ id: string; title: string; created_by: string }>(
    `SELECT id, title, created_by FROM exams WHERE id = $1`,
    [examId]
  );
  if (!existing) return json(res, { error: "Exam not found" }, 404);
  if (!isAdminCaller(caller) && String(existing.created_by) !== String(caller.id)) {
    return json(res, NOT_OWNER.payload, NOT_OWNER.status);
  }

  const sessions = await queryOne<{ count: string | number }>(
    `SELECT COUNT(*) as count FROM student_sessions WHERE exam_id = $1`,
    [examId]
  );
  const sessionCount = Number(sessions?.count ?? 0);
  const force = /(^|[?&])force=(1|true)\b/.test(req.url);
  if (sessionCount > 0 && !force) {
    return json(
      res,
      {
        error: `Cannot delete this exam: ${sessionCount} student session(s) exist. Archive it instead, or retry with ?force=true to delete it with all sessions, answers and results.`,
      },
      409
    );
  }

  // student_sessions / student_answers / exam_results cascade from exams.
  await query(`DELETE FROM exams WHERE id = $1`, [examId]);
  await recordAuditLog({
    req,
    action: "exam.delete",
    entityType: "exam",
    entityId: examId,
    summary: `Menghapus ujian "${existing.title}"${force ? " (force)" : ""}`,
    metadata: { title: existing.title, force, sessionCount },
  });
  json(res, { ok: true });
});