/** SmartCBT — Student Portal API handlers (server-side only) */
import { query, queryOne, addRoute, json } from "./utils.js";
import { ensureResultsPublishedColumn, ensureRetakeSchema } from "./schema.js";
import { SESSION_GRACE_SECONDS, sessionExpiresAtIso } from "./session-time.js";
import {
  NO_CALLER,
  NOT_OWNER,
  callerFromRequest,
  isAdminCaller,
  isStaffCaller,
} from "./ownership.js";

// re-export query so handler files can use it without circular-import issues

// GET /api/student/dashboard/:studentId
addRoute("GET", /^\/api\/student\/dashboard\/[^/]+$/, async (req, res) => {
  const studentId = req.url.match(/^\/api\/student\/dashboard\/([^/]+)$/)![1];

  // ── Ownership (build 139) ── dulu siswa mana pun bisa membaca dashboard
  // siswa lain (nilai + peringkat) cukup dengan token login miliknya.
  const caller = callerFromRequest(req);
  if (!caller) return json(res, NO_CALLER.payload, NO_CALLER.status);
  if (String(studentId) !== String(caller.id) && !isStaffCaller(caller)) {
    return json(res, NOT_OWNER.payload, NOT_OWNER.status);
  }

  const { query } = await import("./utils.js");

  await ensureResultsPublishedColumn();
  await ensureRetakeSchema();

  // Upcoming / active exams assigned to the student's class (including approved retakes even past end_time)
  const rawUpcomingRows = await query(
    `WITH student_class AS (
       SELECT class_id FROM student_profiles WHERE user_id = $1
     )
     SELECT
       e.id, e.title, e.start_time, e.end_time, e.duration_minutes,
       e.dynamic_token, e.is_token_active, e.seb_required, e.status,
       COALESCE(e.passing_score, 75) AS passing_score,
       s.subject_name, c.class_name,
       (SELECT COUNT(*) FROM questions q
        JOIN question_banks qb ON qb.id = q.bank_id
        WHERE qb.id = e.bank_id) as question_count
     FROM exams e
     JOIN question_banks qb ON qb.id = e.bank_id
     JOIN subjects s ON s.id = qb.subject_id
     JOIN exam_class_assignments eca ON eca.exam_id = e.id
     JOIN classes c ON c.id = eca.class_id
     JOIN student_profiles sp ON sp.class_id = c.id
     WHERE sp.user_id = $1
       AND e.status = 'published'
       AND NOT EXISTS (
         SELECT 1 FROM student_sessions ss2
         WHERE ss2.exam_id = e.id AND ss2.student_id = $1 AND ss2.status = 'completed'
       )
       AND (
         e.end_time > NOW()
         OR EXISTS (
           SELECT 1 FROM exam_retake_requests err
           WHERE err.exam_id = e.id AND err.student_id = $1 AND err.status = 'approved'
         )
       )
     ORDER BY e.start_time ASC`,
    [studentId]
  );

  const studentSessions = await query<any>(
    `SELECT id, exam_id, status, attempt_number, last_previous_score, submit_reason
       FROM student_sessions WHERE student_id = $1`,
    [studentId]
  );
  const sessionByExam = new Map<string, any>(
    studentSessions.map((ss: any) => [String(ss.exam_id), ss])
  );

  const retakeRows = await query<any>(
    `SELECT r.*, rev.full_name AS reviewer_name
       FROM exam_retake_requests r
       LEFT JOIN users rev ON rev.id = r.reviewed_by
      WHERE r.student_id = $1
      ORDER BY r.created_at DESC`,
    [studentId]
  );
  const latestRetakeByExam = new Map<string, any>();
  const approvedRetakeByExam = new Map<string, any>();
  for (const r of retakeRows) {
    const key = String(r.exam_id);
    if (!latestRetakeByExam.has(key)) latestRetakeByExam.set(key, r);
    if (r.status === "approved" && !approvedRetakeByExam.has(key)) {
      approvedRetakeByExam.set(key, r);
    }
  }

  const upcomingRows = rawUpcomingRows.map((row: any) => {
    const ss = sessionByExam.get(String(row.id));
    const approved = approvedRetakeByExam.get(String(row.id));
    const attemptNumber = Number(ss?.attempt_number || 1);
    return {
      ...row,
      passing_score: Number(row.passing_score ?? 75),
      attempt_number: attemptNumber,
      last_previous_score:
        ss?.last_previous_score != null ? Number(ss.last_previous_score) : null,
      is_retake: Boolean(approved) || attemptNumber > 1,
      approved_retake_id: approved?.id ?? null,
      retake_review_note: approved?.review_note ?? null,
    };
  });

  // Completed exams with results
  const rawCompletedRows = await query(
    `SELECT
       e.id, e.title, e.start_time, e.end_time, e.duration_minutes,
       COALESCE(e.results_published, TRUE) AS results_published,
       COALESCE(e.passing_score, 75) AS passing_score,
       s.subject_name, c.class_name,
       er.total_score, er.objective_score, er.essay_score,
       er.grade_status, er.generated_at,
       ss.id AS session_id,
       ss.started_at, ss.submitted_at,
       COALESCE(ss.attempt_number, 1) AS attempt_number,
       ss.submit_reason, ss.last_previous_score,
       (SELECT COUNT(*) FROM questions q
        JOIN question_banks qb ON qb.id = q.bank_id
        WHERE qb.id = e.bank_id) as question_count,
       sp.student_number,
       (SELECT COUNT(*) FROM student_answers sa WHERE sa.session_id = ss.id AND sa.is_correct = TRUE) as correct_count,
       (SELECT COUNT(*) FROM student_answers sa WHERE sa.session_id = ss.id AND sa.is_correct = FALSE) as wrong_count,
       (SELECT COUNT(*) FROM student_sessions ss2 WHERE ss2.exam_id = e.id AND ss2.status = 'completed') as total_students,
       (SELECT COUNT(*) FROM student_sessions ss3 WHERE ss3.exam_id = e.id AND ss3.status = 'completed'
          AND ss3.submitted_at <= ss.submitted_at) as rank
     FROM exams e
     JOIN student_sessions ss ON ss.exam_id = e.id AND ss.student_id = $1
     JOIN question_banks qb ON qb.id = e.bank_id
     JOIN subjects s ON s.id = qb.subject_id
     LEFT JOIN exam_results er ON er.session_id = ss.id
     LEFT JOIN student_profiles sp ON sp.user_id = ss.student_id
     LEFT JOIN classes c ON c.id = sp.class_id
     WHERE ss.status = 'completed'
     ORDER BY ss.submitted_at DESC NULLS LAST`,
    [studentId]
  );

  const callerIsStaff = isStaffCaller(caller);
  const completedRows = rawCompletedRows.map((row: any) => {
    const published = row.results_published !== false && row.results_published !== 0;
    const latestRetake = latestRetakeByExam.get(String(row.id));
    const retakeMeta = {
      passing_score: Number(row.passing_score ?? 75),
      attempt_number: Number(row.attempt_number || 1),
      submit_reason: row.submit_reason ?? null,
      last_previous_score:
        row.last_previous_score != null ? Number(row.last_previous_score) : null,
      retake_id: latestRetake?.id ?? null,
      retake_status: latestRetake?.status ?? null,
      retake_type: latestRetake?.request_type ?? null,
      retake_reason: latestRetake?.reason ?? null,
      retake_review_note: latestRetake?.review_note ?? null,
      retake_created_at: latestRetake?.created_at ?? null,
    };
    if (published || callerIsStaff) {
      return { ...row, ...retakeMeta, results_published: published };
    }
    return {
      ...row,
      ...retakeMeta,
      results_published: false,
      total_score: null,
      objective_score: null,
      essay_score: null,
      grade_status: "pending",
      correct_count: null,
      wrong_count: null,
      rank: null,
    };
  });

  // Student profile
  const profile = await queryOne(
    `SELECT sp.*, c.class_name, c.grade_level, u.full_name
     FROM student_profiles sp
     JOIN classes c ON c.id = sp.class_id
     JOIN users u ON u.id = sp.user_id
     WHERE sp.user_id = $1`,
    [studentId]
  );

  json(res, { upcoming: upcomingRows, completed: completedRows, profile });
});

// GET /api/exam/:examId/questions/:studentId
addRoute("GET", /^\/api\/exam\/[^/]+\/questions\/[^/]+$/, async (req, res) => {
  const parts = req.url.match(/^\/api\/exam\/([^/]+)\/questions\/([^/]+)$/)!;
  const examId = parts[1];
  const studentId = parts[2];

  // ── Ownership (build 139) ── naskah + jawaban tersimpan sesi hanya untuk
  // pemiliknya (admin boleh, untuk dukungan teknis).
  const caller = callerFromRequest(req);
  if (!caller) return json(res, NO_CALLER.payload, NO_CALLER.status);
  if (String(studentId) !== String(caller.id) && !isAdminCaller(caller)) {
    return json(res, NOT_OWNER.payload, NOT_OWNER.status);
  }

  await ensureResultsPublishedColumn();
  await ensureRetakeSchema();

  const exam = await queryOne(
    `SELECT e.*, COALESCE(e.passing_score, 75) as passing_score, qb.title as bank_title,
            s.subject_name, s.subject_code,
            u.full_name as teacher_name,
            c.class_name,
            sp.student_number
     FROM exams e
     JOIN question_banks qb ON qb.id = e.bank_id
     JOIN subjects s ON s.id = qb.subject_id
     JOIN users u ON u.id = qb.teacher_id
     LEFT JOIN student_profiles sp ON sp.user_id = $2
     LEFT JOIN classes c ON c.id = sp.class_id
     WHERE e.id = $1`,
    [examId, studentId]
  );
  if (!exam) return json(res, { error: "Exam not found" }, 404);

  // Explicit column list — `correct_answer` is deliberately NOT exposed to
  // the student so the correct keys cannot be read from the network tab.
  // Scores are recomputed server-side from that column at `/api/answers`.
  const questions = await query(
    `SELECT id, bank_id, question_type, content, media_type, media_url,
            formula_latex, options, score_weight, difficulty_level, created_at
     FROM questions
     WHERE bank_id = $1 ORDER BY created_at`,
    [exam.bank_id]
  );

  const session = await queryOne(
    `SELECT id, extra_time_minutes, started_at, status,
            COALESCE(attempt_number, 1) as attempt_number,
            submit_reason, last_previous_score
     FROM student_sessions WHERE exam_id = $1 AND student_id = $2`,
    [examId, studentId]
  );

  const retakeRequest = await queryOne(
    `SELECT r.*, rev.full_name AS reviewer_name
       FROM exam_retake_requests r
       LEFT JOIN users rev ON rev.id = r.reviewed_by
      WHERE r.exam_id = $1 AND r.student_id = $2
      ORDER BY r.created_at DESC LIMIT 1`,
    [examId, studentId]
  );

  let answers: Record<string, any> = {};
  if (session) {
    const ansRows = await query(
      `SELECT question_id, student_response, is_correct, score_obtained, is_flagged
       FROM student_answers WHERE session_id = $1`,
      [session.id]
    );
    answers = Object.fromEntries(ansRows.map((a: any) => [a.question_id, a]));
  }

  json(res, {
    exam,
    questions,
    existingAnswers: answers,
    sessionId: session?.id ?? null,
    extraTimeMinutes: session ? Number(session.extra_time_minutes) || 0 : 0,
    passingScore: Number(exam.passing_score ?? 75),
    attemptNumber: session ? Number(session.attempt_number || 1) : 1,
    submitReason: session?.submit_reason ?? null,
    lastPreviousScore:
      session?.last_previous_score != null ? Number(session.last_previous_score) : null,
    retakeRequest: retakeRequest ?? null,
    // Build 138 — authoritative countdown source for resume/refresh. A
    // completed session returns its (past) expiresAt; the client treats
    // sessionStatus === "completed" as read-only.
    serverTime: new Date().toISOString(),
    graceSeconds: SESSION_GRACE_SECONDS,
    sessionStatus: session?.status ?? null,
    expiresAt: sessionExpiresAtIso({
      startedAt: session?.started_at,
      durationMinutes: exam.duration_minutes,
      extraTimeMinutes: session?.extra_time_minutes,
    }),
  });
});