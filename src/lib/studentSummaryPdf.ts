import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type {
  AssignmentRow,
  ExamResultsRow,
  LearningModuleRow,
  SchoolSettings,
} from "./api";

export interface StudentSummaryExamItem {
  id: string;
  title: string;
  subjectName: string;
  dateIso: string | null;
  score: number;
  passingScore: number;
  correctCount: number;
  wrongCount: number;
  attemptNumber: number;
  resultsPublished: boolean;
  submitReason?: string | null;
  retakeStatus?: string | null;
}

export interface StudentSummaryStudentInfo {
  fullName: string;
  studentNumber?: string | null;
  className?: string | null;
  institution?: string | null;
  academicYear?: string | null;
  semester?: string | null;
}

export interface StudentSummaryPdfInput {
  student: StudentSummaryStudentInfo;
  exams: StudentSummaryExamItem[];
  assignments: AssignmentRow[];
  modules: LearningModuleRow[];
  lang?: "id" | "en";
  generatedAt?: Date;
}

export interface StudentSummaryStats {
  assignmentsTotal: number;
  assignmentsGraded: number;
  assignmentsSubmitted: number;
  assignmentsPending: number;
  assignmentsAvgScore: number | null;
  examsTotal: number;
  examsPublished: number;
  examsAvgScore: number | null;
  examsBestScore: number | null;
  examsPassedCount: number;
  modulesTotal: number;
  modulesCompleted: number;
  modulesInProgress: number;
  modulesAvgPercent: number;
}

function gradeFromScore(pct: number): string {
  if (pct >= 90) return "A";
  if (pct >= 80) return "B";
  if (pct >= 70) return "C";
  if (pct >= 60) return "D";
  return "E";
}

function formatDateLabel(raw?: string | null, lang: "id" | "en" = "id"): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function sanitizeFileSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9\s_-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 48) || "Siswa";
}

export function mapExamResultsRowForPdf(r: ExamResultsRow): StudentSummaryExamItem {
  const published = r.results_published !== false && Number(r.results_published) !== 0;
  return {
    id: r.id,
    title: r.title || "—",
    subjectName: r.subject_name || "Umum",
    dateIso: r.submitted_at ?? r.generated_at ?? r.start_time ?? null,
    score: published ? Math.round(Number(r.total_score) || 0) : 0,
    passingScore: Number(r.passing_score ?? 75),
    correctCount: published ? Math.round(Number(r.correct_count) || 0) : 0,
    wrongCount: published ? Math.round(Number(r.wrong_count) || 0) : 0,
    attemptNumber: Number(r.attempt_number || 1),
    resultsPublished: published,
    submitReason: r.submit_reason ?? null,
    retakeStatus: r.retake_status ? String(r.retake_status) : null,
  };
}

export function buildStudentSummaryStats(
  exams: StudentSummaryExamItem[],
  assignments: AssignmentRow[],
  modules: LearningModuleRow[],
): StudentSummaryStats {
  const assignmentsTotal = assignments.length;
  const gradedList = assignments.filter((a) => a.submission_status === "graded" && a.score != null);
  const assignmentsGraded = gradedList.length;
  const assignmentsSubmitted = assignments.filter(
    (a) => a.submission_status === "submitted" || a.submission_status === "graded",
  ).length;
  const assignmentsPending = assignments.filter(
    (a) => !a.submission_status || a.submission_status === "returned",
  ).length;
  const assignmentsAvgScore = gradedList.length
    ? Math.round(
        gradedList.reduce((acc, a) => {
          const max = Number(a.max_score) || 100;
          const pct = max > 0 ? (Number(a.score) / max) * 100 : Number(a.score);
          return acc + pct;
        }, 0) / gradedList.length,
      )
    : null;

  const examsTotal = exams.length;
  const publishedExams = exams.filter((e) => e.resultsPublished);
  const examsPublished = publishedExams.length;
  const examsAvgScore = publishedExams.length
    ? Math.round(publishedExams.reduce((acc, e) => acc + e.score, 0) / publishedExams.length)
    : null;
  const examsBestScore = publishedExams.length
    ? Math.max(...publishedExams.map((e) => e.score))
    : null;
  const examsPassedCount = publishedExams.filter((e) => e.score >= e.passingScore).length;

  const modulesTotal = modules.length;
  const modulePercents = modules.map((m) =>
    m.completed ? 100 : Math.max(0, Math.min(100, Math.round(Number(m.max_scroll_percent) || 0))),
  );
  const modulesCompleted = modules.filter(
    (m, i) => !!m.completed || modulePercents[i] >= 99,
  ).length;
  const modulesInProgress = modules.filter(
    (m, i) => !m.completed && modulePercents[i] > 0 && modulePercents[i] < 99,
  ).length;
  const modulesAvgPercent = modules.length
    ? Math.round(modulePercents.reduce((a, b) => a + b, 0) / modules.length)
    : 0;

  return {
    assignmentsTotal,
    assignmentsGraded,
    assignmentsSubmitted,
    assignmentsPending,
    assignmentsAvgScore,
    examsTotal,
    examsPublished,
    examsAvgScore,
    examsBestScore,
    examsPassedCount,
    modulesTotal,
    modulesCompleted,
    modulesInProgress,
    modulesAvgPercent,
  };
}

export function buildStudentInfoFromSettings(
  studentName: string,
  opts: {
    studentNumber?: string | null;
    className?: string | null;
    institution?: string | null;
    settings?: Partial<SchoolSettings> | null;
  } = {},
): StudentSummaryStudentInfo {
  return {
    fullName: studentName || "Siswa",
    studentNumber: opts.studentNumber ?? null,
    className: opts.className ?? null,
    institution: opts.settings?.school_name || opts.institution || "SMK TEKNOLOGI",
    academicYear: opts.settings?.active_academic_year || null,
    semester: opts.settings?.active_semester || null,
  };
}

function drawPageHeader(
  doc: jsPDF,
  student: StudentSummaryStudentInfo,
  sectionIndex: 1 | 2 | 3,
  sectionTitle: string,
  sectionSubtitle: string,
  dateLabel: string,
  lang: "id" | "en",
): number {
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const contentW = pageW - marginX * 2;

  // Institutional top band
  doc.setFillColor(13, 27, 42); // #0D1B2A
  doc.rect(marginX, 12, contentW, 18, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text((student.institution || "SMK TEKNOLOGI").toUpperCase(), marginX + 5, 19.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  const subParts = [
    lang === "en" ? "Student Learning & Grade Summary" : "Laporan Ringkasan Nilai & Progres Siswa",
    student.academicYear ? `TA ${student.academicYear}` : "",
    student.semester
      ? student.semester.charAt(0).toUpperCase() + student.semester.slice(1)
      : "",
  ].filter(Boolean);
  doc.text(subParts.join("  ·  "), marginX + 5, 25.5);

  // Right badge: Section X / 3
  const secTag = lang === "en" ? `SECTION ${sectionIndex} OF 3` : `BAGIAN ${sectionIndex} DARI 3`;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(147, 197, 253);
  doc.text(secTag, pageW - marginX - 5, 22, { align: "right" });

  // Student identity box
  const infoY = 33.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(marginX, infoY, contentW, 18, 2, 2, "FD");

  const col1X = marginX + 4;
  const col2X = marginX + contentW * 0.54;

  doc.setFontSize(8);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(100, 116, 139);
  doc.text(lang === "en" ? "Student Name" : "Nama Siswa", col1X, infoY + 6.2);
  doc.text(lang === "en" ? "Class" : "Kelas", col2X, infoY + 6.2);
  doc.text("NIS / ID", col1X, infoY + 13.5);
  doc.text(lang === "en" ? "Generated" : "Tanggal Cetak", col2X, infoY + 13.5);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(`: ${student.fullName || "—"}`, col1X + 24, infoY + 6.2);
  doc.text(`: ${student.className || "—"}`, col2X + 24, infoY + 6.2);
  doc.setFont("helvetica", "normal");
  doc.text(`: ${student.studentNumber || "—"}`, col1X + 24, infoY + 13.5);
  doc.text(`: ${dateLabel}`, col2X + 24, infoY + 13.5);

  // Section heading
  const headingY = 59.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text(sectionTitle, marginX, headingY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(71, 85, 105);
  doc.text(sectionSubtitle, marginX, headingY + 5);

  return headingY + 9.5;
}

function drawSummaryBoxes(
  doc: jsPDF,
  startY: number,
  boxes: { label: string; value: string; accentRgb?: [number, number, number] }[],
): number {
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const gap = 3.5;
  const totalW = pageW - marginX * 2;
  const boxW = (totalW - gap * (boxes.length - 1)) / boxes.length;
  const boxH = 16.5;

  boxes.forEach((b, idx) => {
    const x = marginX + idx * (boxW + gap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(x, startY, boxW, boxH, 1.8, 1.8, "FD");

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(b.label, x + 3.5, startY + 5.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(11.5);
    const rgb = b.accentRgb ?? [15, 23, 42];
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    doc.text(b.value, x + 3.5, startY + 13);
  });

  return startY + boxH + 5;
}

export function createStudentSummaryPdfDoc(input: StudentSummaryPdfInput): {
  doc: jsPDF;
  fileName: string;
  stats: StudentSummaryStats;
} {
  const lang = input.lang ?? "id";
  const now = input.generatedAt ?? new Date();
  const dateLabel = now.toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const isoDate = now.toISOString().slice(0, 10);
  const fileName = `Ringkasan-Nilai-${sanitizeFileSegment(input.student.fullName)}-${isoDate}.pdf`;

  const stats = buildStudentSummaryStats(input.exams, input.assignments, input.modules);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  // ═══════════════════════════════════════════════════════════════════════════
  // HALAMAN 1 — RINGKASAN NILAI & STATUS TUGAS
  // ═══════════════════════════════════════════════════════════════════════════
  let cursorY = drawPageHeader(
    doc,
    input.student,
    1,
    lang === "en" ? "1. Assignment Grades & Status Summary" : "1. Ringkasan Nilai & Status Tugas",
    lang === "en"
      ? "Complete overview of classroom assignments, submission status, and teacher scores."
      : "Rekap daftar tugas kelas, tenggat pengumpulan, status pengerjaan, dan nilai dari guru.",
    dateLabel,
    lang,
  );

  cursorY = drawSummaryBoxes(doc, cursorY, [
    {
      label: lang === "en" ? "Total Assignments" : "Total Tugas",
      value: String(stats.assignmentsTotal),
    },
    {
      label: lang === "en" ? "Submitted" : "Terkumpul / Dinilai",
      value: String(stats.assignmentsSubmitted),
      accentRgb: [29, 78, 216],
    },
    {
      label: lang === "en" ? "Not Submitted" : "Belum Selesai",
      value: String(stats.assignmentsPending),
      accentRgb: stats.assignmentsPending > 0 ? [217, 119, 6] : [5, 150, 105],
    },
    {
      label: lang === "en" ? "Average Score" : "Rata-rata Nilai Tugas",
      value: stats.assignmentsAvgScore != null ? `${stats.assignmentsAvgScore}/100` : "—",
      accentRgb: [5, 150, 105],
    },
  ]);

  const assignmentRows =
    input.assignments.length === 0
      ? [
          [
            {
              content:
                lang === "en"
                  ? "No assignments recorded for this class yet."
                  : "Belum ada data tugas untuk kelas ini.",
              colSpan: 6,
              styles: { halign: "center" as const, textColor: [100, 116, 139] as [number, number, number], fontStyle: "italic" as const },
            },
          ],
        ]
      : input.assignments.map((a, idx) => {
          const st = a.submission_status ?? null;
          const statusLabel =
            st === "graded"
              ? lang === "en"
                ? "Graded"
                : "Sudah Dinilai"
              : st === "submitted"
                ? lang === "en"
                  ? "Submitted"
                  : "Terkumpul"
                : st === "returned"
                  ? lang === "en"
                    ? "Needs Revision"
                    : "Perlu Revisi"
                  : lang === "en"
                    ? "Pending"
                    : "Belum Dikumpulkan";
          const maxScore = Number(a.max_score) || 100;
          const scoreLabel =
            st === "graded" && a.score != null
              ? `${Math.round(Number(a.score))}/${maxScore}`
              : "—";
          return [
            String(idx + 1),
            a.title || "—",
            a.subject_name || "Umum",
            formatDateLabel(a.due_at, lang),
            statusLabel,
            scoreLabel,
          ];
        });

  autoTable(doc, {
    startY: cursorY,
    margin: { left: 14, right: 14, top: 18, bottom: 20 },
    head: [
      lang === "en"
        ? ["No", "Assignment Title", "Subject", "Due Date", "Status", "Score"]
        : ["No", "Judul Tugas", "Mata Pelajaran", "Tenggat", "Status", "Nilai"],
    ],
    body: assignmentRows,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: { top: 2.8, right: 3, bottom: 2.8, left: 3 },
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [29, 78, 216],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 10 },
      1: { cellWidth: "auto" },
      2: { cellWidth: 36 },
      3: { cellWidth: 24, halign: "center" },
      4: { cellWidth: 34, halign: "center" },
      5: { cellWidth: 22, halign: "right", fontStyle: "bold" },
    },
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // HALAMAN 2 — RINGKASAN NILAI UJIAN
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  cursorY = drawPageHeader(
    doc,
    input.student,
    2,
    lang === "en" ? "2. Exam Results Summary" : "2. Ringkasan Nilai Ujian",
    lang === "en"
      ? "Completed CBT exams, released scores, grades, and passing threshold (KKM) status."
      : "Rekap hasil ujian CBT yang telah diselesaikan beserta KKM, predikat, dan status kelulusan.",
    dateLabel,
    lang,
  );

  cursorY = drawSummaryBoxes(doc, cursorY, [
    {
      label: lang === "en" ? "Exams Completed" : "Ujian Selesai",
      value: String(stats.examsTotal),
    },
    {
      label: lang === "en" ? "Average Score" : "Rata-rata Nilai",
      value: stats.examsAvgScore != null ? `${stats.examsAvgScore}/100` : "—",
      accentRgb: [29, 78, 216],
    },
    {
      label: lang === "en" ? "Highest Score" : "Nilai Tertinggi",
      value: stats.examsBestScore != null ? `${stats.examsBestScore}/100` : "—",
      accentRgb: [5, 150, 105],
    },
    {
      label: lang === "en" ? "Passed KKM" : "Memenuhi KKM",
      value: stats.examsPublished > 0 ? `${stats.examsPassedCount}/${stats.examsPublished}` : "—",
      accentRgb: [5, 150, 105],
    },
  ]);

  const examRows =
    input.exams.length === 0
      ? [
          [
            {
              content:
                lang === "en"
                  ? "No completed exam results yet."
                  : "Belum ada hasil ujian yang tersimpan.",
              colSpan: 7,
              styles: { halign: "center" as const, textColor: [100, 116, 139] as [number, number, number], fontStyle: "italic" as const },
            },
          ],
        ]
      : input.exams.map((r, idx) => {
          const titleText =
            r.attemptNumber > 1
              ? `${r.title} (${lang === "en" ? `Attempt #${r.attemptNumber}` : `Percobaan ke-${r.attemptNumber}`})`
              : r.title;
          if (!r.resultsPublished) {
            return [
              String(idx + 1),
              titleText,
              r.subjectName || "Umum",
              formatDateLabel(r.dateIso, lang),
              String(r.passingScore),
              lang === "en" ? "Withheld" : "Menunggu Rilis",
              lang === "en" ? "Pending teacher release" : "Nilai ditahan guru/admin",
            ];
          }
          const grade = gradeFromScore(r.score);
          const passed = r.score >= r.passingScore;
          const statusStr = passed
            ? lang === "en"
              ? "Passed KKM"
              : "Memenuhi KKM"
            : lang === "en"
              ? "Below KKM"
              : "Di bawah KKM";
          return [
            String(idx + 1),
            titleText,
            r.subjectName || "Umum",
            formatDateLabel(r.dateIso, lang),
            String(r.passingScore),
            `${r.score} (${grade})`,
            statusStr,
          ];
        });

  autoTable(doc, {
    startY: cursorY,
    margin: { left: 14, right: 14, top: 18, bottom: 20 },
    head: [
      lang === "en"
        ? ["No", "Exam Title", "Subject", "Date", "KKM", "Score", "Status"]
        : ["No", "Nama Ujian", "Mata Pelajaran", "Tanggal", "KKM", "Nilai", "Keterangan"],
    ],
    body: examRows,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: { top: 2.8, right: 3, bottom: 2.8, left: 3 },
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [13, 27, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 10 },
      1: { cellWidth: "auto" },
      2: { cellWidth: 28 },
      3: { cellWidth: 24, halign: "center" },
      4: { cellWidth: 13, halign: "center" },
      5: { cellWidth: 28, halign: "center", fontStyle: "bold" },
      6: { cellWidth: 34, halign: "center" },
    },
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // HALAMAN 3 — RINGKASAN MODUL BELAJAR
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  cursorY = drawPageHeader(
    doc,
    input.student,
    3,
    lang === "en" ? "3. Learning Modules Progress Summary" : "3. Ringkasan Progres Modul Belajar",
    lang === "en"
      ? "Reading progress, estimated study duration, and completion status for assigned modules."
      : "Rekap keterbacaan materi ajar, estimasi durasi belajar, dan status penyelesaian modul.",
    dateLabel,
    lang,
  );

  cursorY = drawSummaryBoxes(doc, cursorY, [
    {
      label: lang === "en" ? "Total Modules" : "Total Modul",
      value: String(stats.modulesTotal),
    },
    {
      label: lang === "en" ? "Completed" : "Modul Selesai",
      value: String(stats.modulesCompleted),
      accentRgb: [5, 150, 105],
    },
    {
      label: lang === "en" ? "In Progress" : "Sedang Dibaca",
      value: String(stats.modulesInProgress),
      accentRgb: [29, 78, 216],
    },
    {
      label: lang === "en" ? "Average Progress" : "Rata-rata Progres",
      value: `${stats.modulesAvgPercent}%`,
      accentRgb: [124, 58, 237],
    },
  ]);

  const moduleRows =
    input.modules.length === 0
      ? [
          [
            {
              content:
                lang === "en"
                  ? "No learning modules assigned yet."
                  : "Belum ada modul belajar untuk kelas ini.",
              colSpan: 6,
              styles: { halign: "center" as const, textColor: [100, 116, 139] as [number, number, number], fontStyle: "italic" as const },
            },
          ],
        ]
      : input.modules.map((m, idx) => {
          const pct = m.completed
            ? 100
            : Math.max(0, Math.min(100, Math.round(Number(m.max_scroll_percent) || 0)));
          const done = !!m.completed || pct >= 99;
          const statusLabel = done
            ? lang === "en"
              ? "Completed"
              : "Selesai"
            : pct > 0
              ? lang === "en"
                ? "In Progress"
                : "Sedang Dibaca"
              : lang === "en"
                ? "Not Started"
                : "Belum Dibuka";
          const mins = Number(m.estimated_minutes) || 0;
          return [
            String(idx + 1),
            m.title || "—",
            m.subject_name || "Umum",
            mins > 0 ? `${mins} ${lang === "en" ? "min" : "menit"}` : "—",
            `${pct}%`,
            statusLabel,
          ];
        });

  autoTable(doc, {
    startY: cursorY,
    margin: { left: 14, right: 14, top: 18, bottom: 20 },
    head: [
      lang === "en"
        ? ["No", "Module Title", "Subject", "Est. Time", "Progress", "Status"]
        : ["No", "Judul Modul", "Mata Pelajaran", "Estimasi", "Progres", "Status"],
    ],
    body: moduleRows,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: { top: 2.8, right: 3, bottom: 2.8, left: 3 },
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [5, 150, 105],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 10 },
      1: { cellWidth: "auto" },
      2: { cellWidth: 36 },
      3: { cellWidth: 24, halign: "center" },
      4: { cellWidth: 20, halign: "right", fontStyle: "bold" },
      5: { cellWidth: 28, halign: "center" },
    },
  });

  // Stamp footer across every page
  const totalPages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, pageH - 13, pageW - 14, pageH - 13);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    const leftFooter = `${input.student.institution || "SMK TEKNOLOGI"} · ${input.student.fullName}`;
    const rightFooter =
      lang === "en" ? `Page ${p} of ${totalPages}` : `Halaman ${p} dari ${totalPages}`;
    doc.text(leftFooter, 14, pageH - 8);
    doc.text(rightFooter, pageW - 14, pageH - 8, { align: "right" });
  }

  return { doc, fileName, stats };
}

export function downloadStudentSummaryPdf(input: StudentSummaryPdfInput): {
  fileName: string;
  pageCount: number;
} {
  const { doc, fileName } = createStudentSummaryPdfDoc(input);
  doc.save(fileName);
  return { fileName, pageCount: doc.getNumberOfPages() };
}
