import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

process.env.MOCK_DB = "true";

interface MockResCapture {
  status: number;
  headers: Record<string, any>;
  body: any;
  raw: string;
}

function makeReq(
  method: string,
  url: string,
  token?: string,
  body?: unknown,
): any {
  const emitter = new EventEmitter() as any;
  emitter.method = method;
  emitter.url = url;
  emitter.headers = token ? { authorization: `Bearer ${token}` } : {};
  emitter.socket = { remoteAddress: "127.0.0.1" };
  if (body !== undefined) {
    emitter.body = typeof body === "string" ? body : JSON.stringify(body);
  } else {
    emitter.readableEnded = true;
  }
  return emitter;
}

function makeRes(): { res: any; done: Promise<MockResCapture> } {
  const headers: Record<string, any> = {};
  let status = 200;
  let resolveDone!: (value: MockResCapture) => void;
  const done = new Promise<MockResCapture>((resolve) => {
    resolveDone = resolve;
  });
  const res: any = {
    statusCode: 200,
    setHeader(k: string, v: any) {
      headers[k.toLowerCase()] = v;
    },
    writeHead(code: number, hdrs?: Record<string, any>) {
      status = code;
      res.statusCode = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = v;
      }
    },
    end(chunk?: any) {
      const raw = chunk ? String(chunk) : "";
      let parsed: any = raw;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        /* keep raw string */
      }
      resolveDone({ status, headers, body: parsed, raw });
    },
  };
  return { res, done };
}

test("Exams API: PUT /api/exams/:id handles rescheduling, validation, ownership, tokens, and MySQL translation", async () => {
  const { handleRequest } = await import("./index.js");
  const { createSession, revokeSession } = await import("./auth-session.js");
  const { toMysqlSql } = await import("../db.js");

  const teacherToken = createSession({
    id: "00000000-0000-0000-0000-000000000002",
    username: "guru_matematika",
    full_name: "Budi Santoso, S.Pd.",
    role: "teacher",
    status: "active",
  });
  const otherTeacherToken = createSession({
    id: "00000000-0000-0000-0000-000000000099",
    username: "guru_lain",
    full_name: "Guru Lain",
    role: "teacher",
    status: "active",
  });
  const adminToken = createSession({
    id: "00000000-0000-0000-0000-000000000001",
    username: "superadmin",
    full_name: "Administrator Sistem",
    role: "super_admin",
    status: "active",
  });
  const studentToken = createSession({
    id: "00000000-0000-0000-0000-000000000003",
    username: "siswa_andi",
    full_name: "Andi Prasetyo",
    role: "student",
    status: "active",
  });

  async function callApi(method: string, url: string, token?: string, body?: unknown) {
    const req = makeReq(method, url, token, body);
    const { res, done } = makeRes();
    const handled = await handleRequest(req, res);
    assert.equal(handled, true, `Route not handled: ${method} ${url}`);
    return await done;
  }

  try {
    // 1. Create a scheduled exam via POST /api/exams
    const tStart = new Date(Date.now() + 2 * 3600_000).toISOString();
    const tEnd = new Date(Date.now() + 4 * 3600_000).toISOString();
    const created = await callApi("POST", "/api/exams", teacherToken, {
      title: "LATIHAN INGGRIS",
      bankId: "aaaaaaaa-0000-0000-0000-000000000001",
      createdBy: "00000000-0000-0000-0000-000000000002",
      durationMinutes: 90,
      passingScore: 75,
      startTime: tStart,
      endTime: tEnd,
      classIds: [1],
      randomizeQuestions: true,
      randomizeOptions: true,
      sebRequired: false,
      generateToken: true,
      status: "published",
    });
    assert.equal(created.status, 201);
    const examId = created.body?.exam?.id;
    assert.ok(examId);
    assert.equal(created.body.exam.is_token_active, true);
    assert.equal(created.body.exam.dynamic_token.length, 6);

    // 2. Auth & ownership gates on PUT /api/exams/:id
    const unauth = await callApi("PUT", `/api/exams/${examId}`, undefined, { title: "Hack" });
    assert.equal(unauth.status, 401);

    const asStudent = await callApi("PUT", `/api/exams/${examId}`, studentToken, { title: "Hack" });
    assert.equal(asStudent.status, 403);

    const asOtherTeacher = await callApi("PUT", `/api/exams/${examId}`, otherTeacherToken, { title: "Hack" });
    assert.equal(asOtherTeacher.status, 403);

    // 3. Invalid inputs return 400/404, never 500
    const missingExam = await callApi("PUT", "/api/exams/not-existing-exam-id", teacherToken, { title: "Test" });
    assert.equal(missingExam.status, 404);

    const badEndTime = await callApi("PUT", `/api/exams/${examId}`, teacherToken, {
      startTime: tEnd,
      endTime: tStart,
    });
    assert.equal(badEndTime.status, 400);

    const badDuration = await callApi("PUT", `/api/exams/${examId}`, teacherToken, {
      durationMinutes: 0,
    });
    assert.equal(badDuration.status, 400);

    const tooLongTitle = await callApi("PUT", `/api/exams/${examId}`, teacherToken, {
      title: "X".repeat(205),
    });
    assert.equal(tooLongTitle.status, 400);

    // Unknown classIds must reject 400 BEFORE wiping existing class assignments
    const badClass = await callApi("PUT", `/api/exams/${examId}`, teacherToken, {
      title: "Should Not Persist",
      classIds: [1, 99999],
    });
    assert.equal(badClass.status, 400);

    const detailAfterBadClass = await callApi("GET", `/api/exams/${examId}`, teacherToken);
    assert.equal(detailAfterBadClass.status, 200);
    assert.equal(detailAfterBadClass.body.exam.title, "LATIHAN INGGRIS");
    assert.deepEqual(detailAfterBadClass.body.classIds, [1]);

    // Raw JSON `null` body must not throw 500
    const nullBodyRes = await callApi("PUT", `/api/exams/${examId}`, teacherToken, "null");
    assert.equal(nullBodyRes.status, 200);

    // 4. Successful reschedule + duplicate classIds deduplication + deactivateToken
    const nextStart = new Date(Date.now() + 5 * 3600_000).toISOString();
    const nextEnd = new Date(Date.now() + 7 * 3600_000).toISOString();
    const updated = await callApi("PUT", `/api/exams/${examId}`, teacherToken, {
      title: "LATIHAN INGGRIS (Jadwal Baru)",
      durationMinutes: 120,
      passingScore: 80,
      startTime: nextStart,
      endTime: nextEnd,
      classIds: [1, 1],
      sebRequired: true,
      status: "published",
      deactivateToken: true,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.exam.title, "LATIHAN INGGRIS (Jadwal Baru)");
    assert.equal(Number(updated.body.exam.duration_minutes), 120);
    assert.equal(Number(updated.body.exam.passing_score), 80);
    assert.equal(updated.body.exam.seb_required, true);
    assert.equal(updated.body.exam.is_token_active, false);

    const detailAfterUpdate = await callApi("GET", `/api/exams/${examId}`, teacherToken);
    assert.equal(detailAfterUpdate.status, 200);
    assert.deepEqual(detailAfterUpdate.body.classIds, [1]);

    // 5. Super admin can regenerate token on another teacher's exam
    const adminRegen = await callApi("PUT", `/api/exams/${examId}`, adminToken, {
      regenerateToken: true,
    });
    assert.equal(adminRegen.status, 200);
    assert.equal(adminRegen.body.exam.is_token_active, true);
    assert.equal(adminRegen.body.exam.dynamic_token.length, 6);

    // 6. MySQL translation sanity check for UPDATE exams and INSERT exam_class_assignments
    const mysqlUpdate = toMysqlSql(
      `UPDATE exams SET title = $1, start_time = $2, end_time = $3, status = $4 WHERE id = $5`,
    );
    assert.equal(
      mysqlUpdate,
      `UPDATE exams SET title = ?, start_time = ?, end_time = ?, status = ? WHERE id = ?`,
    );
  } finally {
    revokeSession(teacherToken);
    revokeSession(otherTeacherToken);
    revokeSession(adminToken);
    revokeSession(studentToken);
  }
});
