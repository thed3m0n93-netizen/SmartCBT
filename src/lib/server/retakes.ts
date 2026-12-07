/** SmartCBT — Exam Retake & Remedial Approval API handlers (server-side only) */
import { randomUUID } from "node:crypto";
import { query, queryOne, addRoute, json, type AuthenticatedRequest } from "./utils.js";
import { ensureRetakeSchema } from "./schema.js";
import {
  NO_CALLER,
  NOT_OWNER,
  callerFromRequest,
  isAdminCaller,
  requireStaff,
} from "./ownership.js";
import { recordAuditLog } from "./audit.js";

const VALID_REQUEST_TYPES = ["remedial", "technical_issue", "retake"] as const;
type RetakeRequestType = (typeof VALID_REQUEST_TYPES)[number];

function parseRequestType(raw: unknown, submitReason?: string | null): RetakeRequestType {
  const s = String(raw ?? "").trim().toLowerCase();
  if ((VALID_REQUEST_TYPES as readonly string[]).includes(s)) {
    return s as RetakeRequestType;
  }
  if (submitReason === "time_up" || submitReason === "anticheat" || submitReason === "force_submit") {
    return "technical_issue";
  }
  return "remedial";
}

/**
 * Resets a completed `student_sessions` row cleanly for a fresh retake attempt
 * while clearing prior answers/result rows (the historical score stays archived
 * inside `exam_retake_requests.previous_score` and `last_previous_score`).
 */
async function unlockSessionForRetake(
  sessionId: string,
  previousScore: number | null,
  extraTimeMinutes: number,
): Promise<void> {
  await query(`DELETE FROM student_answers WHERE session_id = $1`, [sessionId]);
  await query(`DELETE FROM exam_results WHERE session_id = $1`, [sessionId]);
  await query(
    `UPDATE student_sessions
        SET status = 'not_started',
            attempt_number = COALESCE(attempt_number, 1) + 1,
            last_previous_score = $1,
            started_at = NULL,
            submitted_at = NULL,
            submit_reason = NULL,
            focus_loss_count = 0,
            anticheat_violations = 0,
            flag_reason = NULL,
            flagged_at = NULL,
            extra_time_minutes = COALESCE(extra_time_minutes, 0) + $2
      WHERE id = $3`,
    [previousScore, Math.max(0, Math.round(extraTimeMinutes)), sessionId],
  );
}

// GET /api/retakes/my — logged-in student's own retake/remedial requests
addRoute("GET", /^\/api\/retakes\/my$/, async (req, res) => {
  const caller = callerFromRequest(req);
  if (!caller) return json(res, NO_CALLER.payload, NO_CALLER.status);
  await ensureRetakeSchema();

  const rows = await query(
    `SELECT r.id, r.exam_id, r.student_id, r.session_id,
            r.attempt_number, r.previous_score, r.request_type, r.reason,
            r.status, r.reviewed_by, r.review_note, r.approved_at, r.completed_at,
            r.created_at, r.updated_at,
            e.title AS exam_title,
            COALESCE(e.passing_score, 75) AS passing_score,
            s.subject_name,
            rev.full_name AS reviewer_name
       FROM exam_retake_requests r
       JOIN exams e ON e.id = r.exam_id
       JOIN question_banks qb ON qb.id = e.bank_id
       JOIN subjects s ON s.id = qb.subject_id
       LEFT JOIN users rev ON rev.id = r.reviewed_by
      WHERE r.student_id = $1
      ORDER BY r.created_at DESC`,
    [caller.id],
  );
  json(res, rows);
});

// GET /api/retakes — staff review queue (teacher sees own exams; admin sees all)
addRoute("GET", /^\/api\/retakes$/, async (req: AuthenticatedRequest, res) => {
  if (!requireStaff(req, res)) return;
  await ensureRetakeSchema();
  const caller = req.authUser!;
  const admin = isAdminCaller(caller);

  const urlObj = new URL(req.url, "http://localhost");
  const examId = (urlObj.searchParams.get("examId") || "").trim();
  const status = (urlObj.searchParams.get("status") || "").trim().toLowerCase();

  const conditions: string[] = [];
  const params: any[] = [];
  if (!admin) {
    params.push(caller.id);
    conditions.push(`e.created_by = $${params.length}`);
  }
  if (examId) {
    params.push(examId);
    conditions.push(`r.exam_id = $${params.length}`);
  }
  if (status && status !== "all") {
    params.push(status);
    conditions.push(`r.status = $${params.length}`);
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const rows = await query(
    `SELECT r.id, r.exam_id, r.student_id, r.session_id,
            r.attempt_number, r.previous_score, r.request_type, r.reason,
            r.status, r.reviewed_by, r.review_note, r.approved_at, r.completed_at,
            r.created_at, r.updated_at,
            e.title AS exam_title, e.created_by AS exam_created_by,
            COALESCE(e.passing_score, 75) AS passing_score,
            s.subject_name,
            u.full_name AS student_name, u.username AS student_username,
            sp.student_number, c.class_name, c.grade_level,
            ss.status AS current_session_status, ss.submit_reason,
            COALESCE(ss.attempt_number, 1) AS current_attempt_number,
            er.total_score AS current_score,
            rev.full_name AS reviewer_name
       FROM exam_retake_requests r
       JOIN exams e ON e.id = r.exam_id
       JOIN question_banks qb ON qb.id = e.bank_id
       JOIN subjects s ON s.id = qb.subject_id
       JOIN users u ON u.id = r.student_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN classes c ON c.id = sp.class_id
       LEFT JOIN student_sessions ss ON ss.id = r.session_id
       LEFT JOIN exam_results er ON er.session_id = ss.id
       LEFT JOIN users rev ON rev.id = r.reviewed_by
       ${whereClause}
      ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC`,
    params,
  );
  json(res, rows);
});

// POST /api/retakes/request — student requests a retake/remedial on a completed exam
addRoute("POST", /^\/api\/retakes\/request$/, async (req, res, body) => {
  const caller = callerFromRequest(req, body);
  if (!caller) return json(res, NO_CALLER.payload, NO_CALLER.status);
  if (caller.role !== "student") {
    return json(
      res,
      { error: "Pengajuan mandiri hanya untuk akun siswa. Guru/Admin dapat menggunakan fitur Berikan Ulangi Ujian." },
      403,
    );
  }
  await ensureRetakeSchema();

  const sessionIdInput = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
  const examIdInput = typeof body?.examId === "string" ? body.examId.trim() : "";
  if (!sessionIdInput && !examIdInput) {
    return json(res, { error: "sessionId atau examId wajib diisi" }, 400);
  }

  const session = sessionIdInput
    ? await queryOne<any>(
        `SELECT ss.id, ss.exam_id, ss.student_id, ss.status, ss.attempt_number,
                ss.submit_reason, e.title AS exam_title, er.total_score
           FROM student_sessions ss
           JOIN exams e ON e.id = ss.exam_id
           LEFT JOIN exam_results er ON er.session_id = ss.id
          WHERE ss.id = $1`,
        [sessionIdInput],
      )
    : await queryOne<any>(
        `SELECT ss.id, ss.exam_id, ss.student_id, ss.status, ss.attempt_number,
                ss.submit_reason, e.title AS exam_title, er.total_score
           FROM student_sessions ss
           JOIN exams e ON e.id = ss.exam_id
           LEFT JOIN exam_results er ON er.session_id = ss.id
          WHERE ss.exam_id = $1 AND ss.student_id = $2`,
        [examIdInput, caller.id],
      );

  if (!session) {
    return json(res, { error: "Sesi ujian tidak ditemukan" }, 404);
  }
  if (String(session.student_id) !== String(caller.id)) {
    return json(res, NOT_OWNER.payload, NOT_OWNER.status);
  }
  if (session.status !== "completed") {
    return json(res, { error: "Ujian ulang hanya dapat diajukan setelah sesi ujian selesai/disubmit." }, 409);
  }

  const activeRequest = await queryOne<{ id: string; status: string }>(
    `SELECT id, status FROM exam_retake_requests
      WHERE exam_id = $1 AND student_id = $2 AND status IN ('pending', 'approved')
      ORDER BY created_at DESC LIMIT 1`,
    [session.exam_id, caller.id],
  );
  if (activeRequest) {
    return json(
      res,
      {
        error:
          activeRequest.status === "approved"
            ? "Permohonan ulangi ujian Anda sudah disetujui. Silakan mulai ujian ulang dari dashboard."
            : "Permohonan ulangi ujian Anda masih menunggu persetujuan Guru/Admin.",
      },
      409,
    );
  }

  const requestType = parseRequestType(body?.requestType, session.submit_reason);
  const reason = String(body?.reason ?? "").trim().slice(0, 1000);
  if (!reason) {
    return json(res, { error: "Tuliskan alasan pengajuan ulangi ujian / kendala yang dialami." }, 400);
  }

  const previousScore =
    session.total_score !== null && session.total_score !== undefined
      ? Number(session.total_score)
      : null;
  const attemptNumber = Number(session.attempt_number || 1);
  const id = randomUUID();

  await query(
    `INSERT INTO exam_retake_requests
       (id, exam_id, student_id, session_id, attempt_number, previous_score, request_type, reason, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')`,
    [id, session.exam_id, caller.id, session.id, attemptNumber, previousScore, requestType, reason],
  );

  const created = await queryOne(`SELECT * FROM exam_retake_requests WHERE id = $1`, [id]);

  await recordAuditLog({
    req,
    action: "retake.request",
    entityType: "exam_retake_request",
    entityId: id,
    summary: `Siswa mengajukan ${requestType} untuk ujian "${session.exam_title}"`,
    metadata: { examId: session.exam_id, sessionId: session.id, attemptNumber, previousScore, requestType },
  });

  json(res, { success: true, request: created }, 201);
});

// POST /api/retakes/grant — staff directly grants a retake/remedial without waiting for student request
addRoute("POST", /^\/api\/retakes\/grant$/, async (req: AuthenticatedRequest, res, body) => {
  if (!requireStaff(req, res)) return;
  await ensureRetakeSchema();
  const caller = req.authUser!;

  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
  if (!sessionId) return json(res, { error: "sessionId is required" }, 400);

  const session = await queryOne<any>(
    `SELECT ss.id, ss.exam_id, ss.student_id, ss.status, ss.attempt_number, ss.submit_reason,
            e.title AS exam_title, e.created_by AS exam_created_by,
            u.full_name AS student_name,
            er.total_score
       FROM student_sessions ss
       JOIN exams e ON e.id = ss.exam_id
       JOIN users u ON u.id = ss.student_id
       LEFT JOIN exam_results er ON er.session_id = ss.id
      WHERE ss.id = $1`,
    [sessionId],
  );
  if (!session) return json(res, { error: "Sesi siswa tidak ditemukan" }, 404);
  if (!isAdminCaller(caller) && String(session.exam_created_by) !== String(caller.id)) {
    return json(res, NOT_OWNER.payload, NOT_OWNER.status);
  }
  if (session.status !== "completed") {
    return json(
      res,
      { error: "Sesi belum selesai/disubmit. Gunakan tombol Reset Sesi jika siswa masih mengerjakan." },
      409,
    );
  }

  const extraTimeRaw = Number(body?.extraTimeMinutes ?? 0);
  const extraTimeMinutes =
    Number.isFinite(extraTimeRaw) && extraTimeRaw >= 0 && extraTimeRaw <= 480
      ? Math.round(extraTimeRaw)
      : 0;
  const requestType = parseRequestType(body?.requestType, session.submit_reason);
  const reason = String(
    body?.reason ?? "Diberikan kesempatan ulangi ujian / remidial oleh Guru/Admin",
  )
    .trim()
    .slice(0, 1000);
  const reviewNote = String(body?.reviewNote ?? "").trim().slice(0, 500) || null;
  const previousScore =
    session.total_score !== null && session.total_score !== undefined
      ? Number(session.total_score)
      : null;

  const existingPending = await queryOne<{ id: string }>(
    `SELECT id FROM exam_retake_requests
      WHERE exam_id = $1 AND student_id = $2 AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1`,
    [session.exam_id, session.student_id],
  );

  let requestId: string;
  if (existingPending) {
    requestId = existingPending.id;
    await query(
      `UPDATE exam_retake_requests
          SET status = 'approved', reviewed_by = $1, review_note = COALESCE($2, review_note),
              approved_at = NOW(), updated_at = NOW()
        WHERE id = $3`,
      [caller.id, reviewNote, requestId],
    );
  } else {
    requestId = randomUUID();
    await query(
      `INSERT INTO exam_retake_requests
         (id, exam_id, student_id, session_id, attempt_number, previous_score,
          request_type, reason, status, reviewed_by, review_note, approved_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'approved', $9, $10, NOW())`,
      [
        requestId,
        session.exam_id,
        session.student_id,
        session.id,
        Number(session.attempt_number || 1),
        previousScore,
        requestType,
        reason,
        caller.id,
        reviewNote,
      ],
    );
  }

  await unlockSessionForRetake(session.id, previousScore, extraTimeMinutes);
  const updated = await queryOne(`SELECT * FROM exam_retake_requests WHERE id = $1`, [requestId]);

  await recordAuditLog({
    req,
    action: "retake.grant",
    entityType: "exam_retake_request",
    entityId: requestId,
    summary: `Memberikan kesempatan ulangi ujian untuk ${session.student_name} pada "${session.exam_title}"`,
    metadata: { examId: session.exam_id, studentId: session.student_id, previousScore, extraTimeMinutes },
  });

  json(res, { success: true, request: updated });
});

// POST /api/retakes/:id/approve — approve a pending student retake request
addRoute("POST", /^\/api\/retakes\/[^/]+\/approve$/, async (req: AuthenticatedRequest, res, body) => {
  if (!requireStaff(req, res)) return;
  await ensureRetakeSchema();
  const caller = req.authUser!;
  const id = req.url.split("?")[0].match(/^\/api\/retakes\/([^/]+)\/approve$/)![1];

  const row = await queryOne<any>(
    `SELECT r.*, e.title AS exam_title, e.created_by AS exam_created_by,
            u.full_name AS student_name
       FROM exam_retake_requests r
       JOIN exams e ON e.id = r.exam_id
       JOIN users u ON u.id = r.student_id
      WHERE r.id = $1`,
    [id],
  );
  if (!row) return json(res, { error: "Permohonan tidak ditemukan" }, 404);
  if (!isAdminCaller(caller) && String(row.exam_created_by) !== String(caller.id)) {
    return json(res, NOT_OWNER.payload, NOT_OWNER.status);
  }
  if (row.status !== "pending") {
    return json(res, { error: `Permohonan sudah berstatus "${row.status}"` }, 409);
  }

  const reviewNote = String(body?.reviewNote ?? "").trim().slice(0, 500) || null;
  const extraTimeRaw = Number(body?.extraTimeMinutes ?? 0);
  const extraTimeMinutes =
    Number.isFinite(extraTimeRaw) && extraTimeRaw >= 0 && extraTimeRaw <= 480
      ? Math.round(extraTimeRaw)
      : 0;
  const previousScore =
    row.previous_score !== null && row.previous_score !== undefined
      ? Number(row.previous_score)
      : null;

  await query(
    `UPDATE exam_retake_requests
        SET status = 'approved', reviewed_by = $1, review_note = $2,
            approved_at = NOW(), updated_at = NOW()
      WHERE id = $3`,
    [caller.id, reviewNote, id],
  );

  await unlockSessionForRetake(row.session_id, previousScore, extraTimeMinutes);
  const updated = await queryOne(`SELECT * FROM exam_retake_requests WHERE id = $1`, [id]);

  await recordAuditLog({
    req,
    action: "retake.approve",
    entityType: "exam_retake_request",
    entityId: id,
    summary: `Menyetujui ulangi ujian ${row.student_name} pada "${row.exam_title}"`,
    metadata: { examId: row.exam_id, studentId: row.student_id, extraTimeMinutes, reviewNote },
  });

  json(res, { success: true, request: updated });
});

// POST /api/retakes/:id/reject — reject a pending student retake request
addRoute("POST", /^\/api\/retakes\/[^/]+\/reject$/, async (req: AuthenticatedRequest, res, body) => {
  if (!requireStaff(req, res)) return;
  await ensureRetakeSchema();
  const caller = req.authUser!;
  const id = req.url.split("?")[0].match(/^\/api\/retakes\/([^/]+)\/reject$/)![1];

  const row = await queryOne<any>(
    `SELECT r.*, e.title AS exam_title, e.created_by AS exam_created_by,
            u.full_name AS student_name
       FROM exam_retake_requests r
       JOIN exams e ON e.id = r.exam_id
       JOIN users u ON u.id = r.student_id
      WHERE r.id = $1`,
    [id],
  );
  if (!row) return json(res, { error: "Permohonan tidak ditemukan" }, 404);
  if (!isAdminCaller(caller) && String(row.exam_created_by) !== String(caller.id)) {
    return json(res, NOT_OWNER.payload, NOT_OWNER.status);
  }
  if (row.status !== "pending") {
    return json(res, { error: `Permohonan sudah berstatus "${row.status}"` }, 409);
  }

  const reviewNote = String(body?.reviewNote ?? "").trim().slice(0, 500) || null;
  await query(
    `UPDATE exam_retake_requests
        SET status = 'rejected', reviewed_by = $1, review_note = $2, updated_at = NOW()
      WHERE id = $3`,
    [caller.id, reviewNote, id],
  );
  const updated = await queryOne(`SELECT * FROM exam_retake_requests WHERE id = $1`, [id]);

  await recordAuditLog({
    req,
    action: "retake.reject",
    entityType: "exam_retake_request",
    entityId: id,
    summary: `Menolak permohonan ulangi ujian ${row.student_name} pada "${row.exam_title}"`,
    metadata: { examId: row.exam_id, studentId: row.student_id, reviewNote },
  });

  json(res, { success: true, request: updated });
});
