/**
 * SmartCBT — Student results summary page (ringkasan hasil).
 *
 * A persistent, revisitable overview of a student's outcomes: completed exam
 * results, learning-module progress, and assignment submission status.
 * Previously this file existed but was (a) never registered in the router and
 * (b) rendered its exam rows as a raw template string (so the markup showed as
 * escaped text) with hardcoded fake module data. Build 147 wires it to real,
 * role-scoped endpoints and registers the `/student/summary` route.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Download, Eye, RefreshCw, RotateCcw } from "lucide-react";
import { useAuth } from "../../app/AuthContext";
import { useI18n } from "../../i18n";
import { C, S } from "../../styles/tokens";
import {
  fetchStudentDashboard,
  fetchLearningModules,
  fetchAssignments,
  requestExamRetake,
  type ExamResultsRow,
  type LearningModuleRow,
  type AssignmentRow,
  type RetakeRequestType,
  type StudentProfileData,
} from "../../lib/api";
import {
  buildStudentInfoFromSettings,
  downloadStudentSummaryPdf,
  mapExamResultsRowForPdf,
} from "../../lib/studentSummaryPdf";
import StudentSummaryPdfModal from "../../components/StudentSummaryPdfModal";
import { Btn, Card, Modal, Notice, controlStyle } from "../../components/ui";
import { SearchInput, TablePagination, ResultCount } from "../../components/DataTable";
import { matchesSearch, useDataTable } from "../../hooks/useDataTable";

const GRADE_COLORS: Record<string, string> = {
  A: "#059669",
  B: "#2563EB",
  C: "#D97706",
  D: "#DC2626",
  E: "#6B7280",
};

function gradeFromScore(pct: number): string {
  if (pct >= 90) return "A";
  if (pct >= 80) return "B";
  if (pct >= 70) return "C";
  if (pct >= 60) return "D";
  return "E";
}

function examScore(row: ExamResultsRow): number {
  return Math.round(Number(row.total_score) || 0);
}

export default function StudentSummaryPage() {
  const { t, lang } = useI18n();
  const { user, settings } = useAuth();
  const studentId = user?.id ?? "";

  const [profile, setProfile] = useState<StudentProfileData | null>(null);
  const [exams, setExams] = useState<ExamResultsRow[]>([]);
  const [modules, setModules] = useState<LearningModuleRow[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [retakeTarget, setRetakeTarget] = useState<ExamResultsRow | null>(null);
  const [retakeType, setRetakeType] = useState<RetakeRequestType>("remedial");
  const [retakeReason, setRetakeReason] = useState("");
  const [retakeBusy, setRetakeBusy] = useState(false);
  const [retakeError, setRetakeError] = useState<string | null>(null);
  const [retakeNotice, setRetakeNotice] = useState<string | null>(null);
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [dash, mods, asg] = await Promise.all([
        fetchStudentDashboard(studentId),
        fetchLearningModules(),
        fetchAssignments(),
      ]);
      setProfile(dash.profile ?? null);
      setExams(dash.completed ?? []);
      setModules(mods ?? []);
      setAssignments(asg ?? []);
    } catch (err: any) {
      setError(err?.message || t("Gagal memuat"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId]);

  const filteredExams = useMemo(
    () =>
      exams.filter((r) =>
        matchesSearch(r, search, [(row) => row.title, (row) => row.subject_name]),
      ),
    [exams, search],
  );

  const filteredModules = useMemo(
    () =>
      modules.filter((m) =>
        matchesSearch(m, search, [(row) => row.title, (row) => row.subject_name]),
      ),
    [modules, search],
  );

  const filteredAssignments = useMemo(
    () =>
      assignments.filter((a) =>
        matchesSearch(a, search, [(row) => row.title, (row) => row.subject_name]),
      ),
    [assignments, search],
  );

  const examsTable = useDataTable<ExamResultsRow>(filteredExams, {
    pageSize: 6,
    pageSizeOptions: [6, 12, 24],
  });
  const modulesTable = useDataTable<LearningModuleRow>(filteredModules, {
    pageSize: 6,
    pageSizeOptions: [6, 12, 24],
  });
  const assignmentsTable = useDataTable<AssignmentRow>(filteredAssignments, {
    pageSize: 6,
    pageSizeOptions: [6, 12, 24],
  });

  const pdfStudent = useMemo(() => {
    const gl = String(profile?.grade_level ?? "").trim();
    const cn = String(profile?.class_name ?? "").trim();
    const formattedClass = cn
      ? gl && !cn.toUpperCase().startsWith(gl.toUpperCase())
        ? `${gl} ${cn}`
        : cn
      : null;
    return buildStudentInfoFromSettings(profile?.full_name || user?.name || t("Student"), {
      studentNumber: profile?.student_number ?? null,
      className: formattedClass,
      institution: user?.institution ?? null,
      settings,
    });
  }, [profile, user?.name, user?.institution, settings, t]);

  const pdfExams = useMemo(() => exams.map(mapExamResultsRowForPdf), [exams]);

  const handleDownloadPdf = () => {
    const res = downloadStudentSummaryPdf({
      student: pdfStudent,
      exams: pdfExams,
      assignments,
      modules,
      lang,
    });
    setPdfNotice(
      t("Dokumen PDF ({pages} halaman) berhasil diunduh: {file}", {
        pages: res.pageCount,
        file: res.fileName,
      }),
    );
  };

  const openRetakeModal = (row: ExamResultsRow) => {
    const autoSubmitted =
      row.submit_reason === "time_up" ||
      row.submit_reason === "anticheat" ||
      row.submit_reason === "force_submit";
    setRetakeTarget(row);
    setRetakeType(autoSubmitted ? "technical_issue" : "remedial");
    setRetakeReason("");
    setRetakeError(null);
  };

  const handleSubmitRetake = async () => {
    if (!retakeTarget) return;
    if (!retakeReason.trim()) {
      setRetakeError(t("Tuliskan alasan pengajuan ulangi ujian atau kendala yang dialami."));
      return;
    }
    setRetakeBusy(true);
    setRetakeError(null);
    try {
      await requestExamRetake({
        sessionId: retakeTarget.session_id ?? undefined,
        examId: retakeTarget.id,
        requestType: retakeType,
        reason: retakeReason.trim(),
      });
      setRetakeNotice(
        t("Permohonan ulangi ujian untuk \"{title}\" telah dikirim. Menunggu persetujuan Guru/Admin.", {
          title: retakeTarget.title,
        }),
      );
      setRetakeTarget(null);
      await loadData();
    } catch (err: any) {
      setRetakeError(err?.message || t("Gagal mengirim permohonan ulangi ujian."));
    } finally {
      setRetakeBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 rounded-2xl animate-pulse" style={{ background: C.base.surfaceSoft }} />
          ))}
        </div>
        <div className="h-48 rounded-2xl animate-pulse" style={{ background: C.base.surfaceSoft }} />
      </div>
    );
  }
  if (error) {
    return <Notice type="error">{t("Gagal: {e}", { e: error })}</Notice>;
  }

  const publishedExams = exams.filter((r) => r.results_published !== false);
  const scores = publishedExams.map(examScore);
  const average = scores.length
    ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
    : 0;
  const best = scores.length ? Math.max(...scores) : 0;
  const hasPublished = scores.length > 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold" style={{ color: C.base.text, fontFamily: "var(--font-serif)" }}>
            {t("Ringkasan Nilai")}
          </h1>
          <p className="text-xs sm:text-sm mt-0.5" style={{ color: C.base.textMuted }}>
            {t("Rekap nilai ujian, progres membaca modul belajar, dan status pengumpulan tugas.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={search}
            onChange={(value) => {
              setSearch(value);
              examsTable.reset();
              modulesTable.reset();
              assignmentsTable.reset();
            }}
            placeholder={t("Cari ujian, modul, atau tugas…")}
            width={230}
          />
          <Btn onClick={() => setPdfPreviewOpen(true)} className="whitespace-nowrap shrink-0">
            <Eye size={14} />
            {t("Pratinjau PDF")}
          </Btn>
          <Btn variant="primary" onClick={handleDownloadPdf} className="whitespace-nowrap shrink-0">
            <Download size={14} />
            {t("Download PDF")}
          </Btn>
          <Btn onClick={() => void loadData()} className="whitespace-nowrap shrink-0">
            <RefreshCw size={14} />
            {t("Muat ulang")}
          </Btn>
        </div>
      </div>

      {pdfNotice && <Notice type="ok">{pdfNotice}</Notice>}
      {retakeNotice && <Notice type="ok">{retakeNotice}</Notice>}

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Stat label={t("Jumlah Ujian Selesai")} value={String(exams.length)} />
        <Stat
          label={t("Rata-rata Nilai")}
          value={hasPublished ? String(average) : "—"}
          accent={hasPublished ? GRADE_COLORS[gradeFromScore(average)] : undefined}
        />
        <div className="col-span-2 sm:col-span-1">
          <Stat
            label={t("Nilai Tertinggi")}
            value={hasPublished ? String(best) : "—"}
            accent={hasPublished ? GRADE_COLORS[gradeFromScore(best)] : undefined}
          />
        </div>
      </div>

      <Card pad={false}>
        <SectionHeader title={t("Hasil Ujian")} count={filteredExams.length} />
        <div className="p-4 space-y-2.5">
          {filteredExams.length === 0 ? (
            <Empty>{search ? t("Tidak ada ujian yang cocok") : t("Belum ada hasil ujian")}</Empty>
          ) : (
            examsTable.rows.map((r) => {
              const published = r.results_published !== false;
              const score = examScore(r);
              const passingScore = Number(r.passing_score ?? 75);
              const belowKkm = published && score < passingScore;
              const autoSubmitted =
                r.submit_reason === "time_up" ||
                r.submit_reason === "anticheat" ||
                r.submit_reason === "force_submit";
              const retakeStatus = r.retake_status ?? null;
              const canRequestRetake =
                retakeStatus !== "pending" &&
                retakeStatus !== "approved" &&
                (belowKkm || autoSubmitted || retakeStatus === "rejected");
              const grade = gradeFromScore(score);
              const color = GRADE_COLORS[grade];
              const correct = Number(r.correct_count) || 0;
              const wrong = Number(r.wrong_count) || 0;
              const dateStr = new Date(
                r.submitted_at ?? r.generated_at ?? r.start_time
              ).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
              return (
                <div
                  key={r.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-3.5 py-3 rounded-xl"
                  style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.border}`, boxShadow: S.inset }}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate" style={{ color: C.base.text }}>{r.title}</div>
                    <div className="text-xs mt-0.5 tabular-nums" style={{ color: C.base.textMuted }}>
                      {r.subject_name ?? "Umum"} · {dateStr} · KKM {passingScore}
                      {Number(r.attempt_number || 1) > 1 ? ` · ${t("Percobaan ke-{n}", { n: Number(r.attempt_number) })}` : ""}
                    </div>
                    {published && (correct || wrong) ? (
                      <div className="text-[11px] mt-0.5 tabular-nums" style={{ color: C.base.textFaint }}>
                        {t("Benar")}: {correct} · {t("Salah")}: {wrong} ·{" "}
                        <span style={{ color: belowKkm ? C.warn.dark : C.ok.dark }}>
                          {belowKkm ? t("Di bawah KKM") : t("Memenuhi KKM")}
                        </span>
                      </div>
                    ) : !published ? (
                      <div className="text-[11px] mt-0.5" style={{ color: C.base.textFaint }}>
                        {t("Nilai sedang ditahan oleh guru atau admin")}
                      </div>
                    ) : null}
                    {autoSubmitted && (
                      <div className="text-[11px] mt-0.5" style={{ color: C.warn.dark }}>
                        {r.submit_reason === "time_up"
                          ? t("Submit otomatis: waktu habis")
                          : r.submit_reason === "anticheat"
                            ? t("Submit otomatis: batas fokus/keamanan")
                            : t("Submit otomatis oleh pengawas/sistem")}
                      </div>
                    )}
                    {retakeStatus === "pending" && (
                      <div className="text-[11px] mt-0.5 font-medium" style={{ color: C.warn.dark }}>
                        {t("Menunggu persetujuan ulangi ujian")}
                      </div>
                    )}
                    {retakeStatus === "rejected" && (
                      <div className="text-[11px] mt-0.5" style={{ color: C.danger.text }}>
                        {t("Ulangi ujian ditolak")}{r.retake_review_note ? `: ${r.retake_review_note}` : ""}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                    {canRequestRetake && (
                      <Btn size="sm" variant="amber" onClick={() => openRetakeModal(r)}>
                        <RotateCcw size={13} />
                        {t("Ajukan Ulangi Ujian")}
                      </Btn>
                    )}
                    {published ? (
                      <div className="text-right">
                        <div className="text-2xl font-bold tabular-nums" style={{ color, fontFamily: "var(--font-serif)" }}>{score}</div>
                        <div className="text-[11px] font-semibold" style={{ color }}>{t("Grade")} {grade}</div>
                      </div>
                    ) : (
                      <span
                        className="text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0"
                        style={{ background: C.warn.bg, color: C.warn.dark }}
                      >
                        {t("Menunggu Rilis Nilai")}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
        {filteredExams.length > 0 && <TablePagination {...examsTable.paginationProps} hideOnSinglePage />}
      </Card>

      <Card pad={false}>
        <SectionHeader title={t("Progress Modul")} count={filteredModules.length} />
        <div className="p-4 space-y-3">
          {filteredModules.length === 0 ? (
            <Empty>{search ? t("Tidak ada modul yang cocok") : t("Belum ada modul")}</Empty>
          ) : (
            modulesTable.rows.map((m) => {
              const pct = Math.max(0, Math.min(100, Math.round(Number(m.max_scroll_percent) || 0)));
              const done = !!m.completed;
              const color = done ? C.ok.main : C.brand.main;
              return (
                <div key={m.id}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="text-sm font-medium truncate" style={{ color: C.base.text }}>{m.title}</div>
                    <div className="text-xs font-semibold shrink-0 tabular-nums" style={{ color: done ? C.ok.dark : C.base.textMuted }}>
                      {done ? t("Selesai") : `${pct}%`}
                    </div>
                  </div>
                  <div className="text-[11px] mb-1.5" style={{ color: C.base.textFaint }}>{m.subject_name ?? "Umum"}</div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ background: C.base.surfaceSoft }}>
                    <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: color }} />
                  </div>
                </div>
              );
            })
          )}
        </div>
        {filteredModules.length > 0 && <TablePagination {...modulesTable.paginationProps} hideOnSinglePage />}
      </Card>

      <Card pad={false}>
        <SectionHeader title={t("Status Tugas")} count={filteredAssignments.length} />
        <div className="p-4 space-y-2.5">
          {filteredAssignments.length === 0 ? (
            <Empty>{search ? t("Tidak ada tugas yang cocok") : t("Belum ada data tugas")}</Empty>
          ) : (
            assignmentsTable.rows.map((a) => {
              const status = a.submission_status ?? null;
              const label =
                status === "graded" ? t("Sudah Dinilai") :
                status === "submitted" ? t("Terkumpul") :
                status === "returned" ? t("Perlu Revisi") :
                t("Belum Dikumpulkan");
              const fg =
                status === "graded" ? C.ok.dark :
                status === "submitted" ? C.brand.dark :
                status === "returned" ? C.warn.dark : C.base.textMuted;
              const score = a.score != null ? Math.round(Number(a.score)) : null;
              const max = Number(a.max_score) || 100;
              return (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl"
                  style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.border}`, boxShadow: S.inset }}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate" style={{ color: C.base.text }}>{a.title}</div>
                    <div className="text-xs mt-0.5" style={{ color: C.base.textMuted }}>{a.subject_name ?? "Umum"}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-semibold" style={{ color: fg }}>
                      {label}
                    </div>
                    {status === "graded" && score != null ? (
                      <div className="text-xs mt-0.5 tabular-nums font-medium" style={{ color: C.base.text }}>{score}/{max}</div>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
        {filteredAssignments.length > 0 && <TablePagination {...assignmentsTable.paginationProps} hideOnSinglePage />}
      </Card>

      {retakeTarget && (
        <Modal
          title={t("Ajukan Ulangi Ujian / Remidial")}
          onClose={() => !retakeBusy && setRetakeTarget(null)}
          dismissable={!retakeBusy}
          actions={
            <>
              <Btn onClick={() => setRetakeTarget(null)} disabled={retakeBusy} style={{ flex: 1 }}>
                {t("Batal")}
              </Btn>
              <Btn variant="primary" onClick={handleSubmitRetake} disabled={retakeBusy} style={{ flex: 1 }}>
                <RotateCcw size={14} />
                {retakeBusy ? t("Mengirim…") : t("Kirim Permohonan")}
              </Btn>
            </>
          }
        >
          <div className="space-y-3">
            <div className="text-xs leading-relaxed" style={{ color: C.base.textMuted }}>
              <strong style={{ color: C.base.text }}>{retakeTarget.title}</strong>
              {retakeTarget.results_published !== false
                ? ` · ${t("Nilai")}: ${examScore(retakeTarget)}/100 (KKM ${Number(retakeTarget.passing_score ?? 75)})`
                : ""}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: C.base.textBody }}>
                {t("Kategori Pengajuan")}
              </label>
              <select
                value={retakeType}
                onChange={(e) => setRetakeType(e.target.value as RetakeRequestType)}
                disabled={retakeBusy}
                className="w-full px-3 py-2.5 rounded-xl text-sm outline-none"
                style={controlStyle}
              >
                <option value="remedial">{t("Remidial (Nilai belum memenuhi KKM)")}</option>
                <option value="technical_issue">{t("Kendala Teknis / Submit Otomatis")}</option>
                <option value="retake">{t("Ujian Ulang Lainnya")}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: C.base.textBody }}>
                {t("Alasan / Keterangan untuk Guru & Admin")}
              </label>
              <textarea
                rows={3}
                maxLength={1000}
                value={retakeReason}
                onChange={(e) => setRetakeReason(e.target.value)}
                disabled={retakeBusy}
                placeholder={t("Jelaskan kendala atau alasan mengapa Anda perlu mengulang ujian…")}
                className="w-full px-3 py-2.5 rounded-xl text-sm outline-none resize-none"
                style={controlStyle}
              />
            </div>
            {retakeError && <Notice type="error">{retakeError}</Notice>}
          </div>
        </Modal>
      )}

      <StudentSummaryPdfModal
        open={pdfPreviewOpen}
        onClose={() => setPdfPreviewOpen(false)}
        student={pdfStudent}
        exams={pdfExams}
        assignments={assignments}
        modules={modules}
        onDownloaded={(res) => {
          setPdfNotice(
            t("Dokumen PDF ({pages} halaman) berhasil diunduh: {file}", {
              pages: res.pageCount,
              file: res.fileName,
            }),
          );
        }}
      />
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <Card>
      <div className="text-xs" style={{ color: C.base.textMuted }}>{label}</div>
      <div className="text-3xl font-bold mt-1 tabular-nums" style={{ color: accent ?? C.base.text, fontFamily: "var(--font-serif)" }}>
        {value}
      </div>
    </Card>
  );
}

function SectionHeader({ title, count }: { title: string; count: number }) {
  return (
    <div className="px-4 py-3.5 border-b flex items-center justify-between gap-2" style={{ borderColor: C.base.borderLight }}>
      <h2 className="font-bold text-base sm:text-lg" style={{ color: C.base.text, fontFamily: "var(--font-serif)" }}>{title}</h2>
      <ResultCount count={count} />
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="text-center text-sm py-6" style={{ color: C.base.textMuted }}>{children}</div>;
}

