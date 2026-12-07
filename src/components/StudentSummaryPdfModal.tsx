import { Download, Printer } from "lucide-react";
import { Btn, Modal } from "./ui";
import { C, S } from "../styles/tokens";
import { useI18n } from "../i18n";
import {
  buildStudentSummaryStats,
  downloadStudentSummaryPdf,
  type StudentSummaryExamItem,
  type StudentSummaryStudentInfo,
} from "../lib/studentSummaryPdf";
import type { AssignmentRow, LearningModuleRow } from "../lib/api";

export interface StudentSummaryPdfModalProps {
  open: boolean;
  onClose: () => void;
  student: StudentSummaryStudentInfo;
  exams: StudentSummaryExamItem[];
  assignments: AssignmentRow[];
  modules: LearningModuleRow[];
  onDownloaded?: (info: { fileName: string; pageCount: number }) => void;
}

function gradeFromScore(pct: number): string {
  if (pct >= 90) return "A";
  if (pct >= 80) return "B";
  if (pct >= 70) return "C";
  if (pct >= 60) return "D";
  return "E";
}

function formatDate(raw?: string | null, lang: "id" | "en" = "id"): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function StudentSummaryPdfModal({
  open,
  onClose,
  student,
  exams,
  assignments,
  modules,
  onDownloaded,
}: StudentSummaryPdfModalProps) {
  const { t, lang } = useI18n();
  if (!open) return null;

  const stats = buildStudentSummaryStats(exams, assignments, modules);
  const dateLabel = new Date().toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const handleDownload = () => {
    const res = downloadStudentSummaryPdf({
      student,
      exams,
      assignments,
      modules,
      lang,
    });
    onDownloaded?.(res);
  };

  return (
    <Modal
      title={t("Pratinjau Ringkasan Nilai (3 Halaman PDF)")}
      onClose={onClose}
      width={920}
      actions={
        <>
          <Btn onClick={onClose} style={{ flex: 1 }}>
            {t("Tutup")}
          </Btn>
          <Btn onClick={() => window.print()} style={{ flex: 1 }}>
            <Printer size={15} />
            <span>{t("Cetak")}</span>
          </Btn>
          <Btn variant="primary" onClick={handleDownload} style={{ flex: 1 }}>
            <Download size={15} />
            <span>{t("Download PDF")}</span>
          </Btn>
        </>
      }
    >
      <div id="smartcbt-print-report" className="space-y-6">
        {/* HALAMAN 1 — TUGAS */}
        <section
          className="rounded-2xl p-5 space-y-4"
          style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
        >
          <SheetHeader
            student={student}
            dateLabel={dateLabel}
            pageTag={t("Halaman 1 · Tugas")}
            title={t("1. Ringkasan Nilai & Status Tugas")}
            subtitle={t("Rekap daftar tugas kelas, tenggat pengumpulan, status pengerjaan, dan nilai dari guru.")}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <MiniStat label={t("Total Tugas")} value={String(stats.assignmentsTotal)} />
            <MiniStat label={t("Terkumpul / Dinilai")} value={String(stats.assignmentsSubmitted)} color={C.brand.main} />
            <MiniStat label={t("Belum Selesai")} value={String(stats.assignmentsPending)} color={stats.assignmentsPending > 0 ? C.warn.dark : C.ok.dark} />
            <MiniStat
              label={t("Rata-rata Nilai Tugas")}
              value={stats.assignmentsAvgScore != null ? `${stats.assignmentsAvgScore}/100` : "—"}
              color={C.ok.dark}
            />
          </div>
          <div className="overflow-x-auto rounded-xl" style={{ border: `1px solid ${C.base.borderLight}` }}>
            <table className="w-full text-xs">
              <thead>
                <tr style={{ background: C.brand.main, color: "#FFFFFF" }}>
                  <th className="px-3 py-2 text-center font-semibold w-10">No</th>
                  <th className="px-3 py-2 text-left font-semibold">{t("Judul Tugas")}</th>
                  <th className="px-3 py-2 text-left font-semibold">{t("Mata Pelajaran")}</th>
                  <th className="px-3 py-2 text-center font-semibold">{t("Tenggat")}</th>
                  <th className="px-3 py-2 text-center font-semibold">{t("Status")}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t("Nilai")}</th>
                </tr>
              </thead>
              <tbody>
                {assignments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-5 text-center italic" style={{ color: C.base.textMuted }}>
                      {t("Belum ada data tugas")}
                    </td>
                  </tr>
                ) : (
                  assignments.map((a, idx) => {
                    const st = a.submission_status ?? null;
                    const label =
                      st === "graded" ? t("Sudah Dinilai") :
                      st === "submitted" ? t("Terkumpul") :
                      st === "returned" ? t("Perlu Revisi") :
                      t("Belum Dikumpulkan");
                    const max = Number(a.max_score) || 100;
                    const val = st === "graded" && a.score != null ? `${Math.round(Number(a.score))}/${max}` : "—";
                    return (
                      <tr key={a.id} style={{ borderTop: `1px solid ${C.base.borderLight}`, background: idx % 2 === 1 ? C.base.surfaceMuted : "transparent" }}>
                        <td className="px-3 py-2 text-center tabular-nums" style={{ color: C.base.textMuted }}>{idx + 1}</td>
                        <td className="px-3 py-2 font-medium" style={{ color: C.base.text }}>{a.title}</td>
                        <td className="px-3 py-2" style={{ color: C.base.textMuted }}>{a.subject_name || "Umum"}</td>
                        <td className="px-3 py-2 text-center tabular-nums" style={{ color: C.base.textMuted }}>{formatDate(a.due_at, lang)}</td>
                        <td className="px-3 py-2 text-center">{label}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums" style={{ color: C.base.text }}>{val}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* HALAMAN 2 — UJIAN */}
        <section
          className="smartcbt-page-break rounded-2xl p-5 space-y-4"
          style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
        >
          <SheetHeader
            student={student}
            dateLabel={dateLabel}
            pageTag={t("Halaman 2 · Ujian")}
            title={t("2. Ringkasan Nilai Ujian")}
            subtitle={t("Rekap hasil ujian CBT yang telah diselesaikan beserta KKM, predikat, dan status kelulusan.")}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <MiniStat label={t("Jumlah Ujian Selesai")} value={String(stats.examsTotal)} />
            <MiniStat
              label={t("Rata-rata Nilai")}
              value={stats.examsAvgScore != null ? `${stats.examsAvgScore}/100` : "—"}
              color={C.brand.main}
            />
            <MiniStat
              label={t("Nilai Tertinggi")}
              value={stats.examsBestScore != null ? `${stats.examsBestScore}/100` : "—"}
              color={C.ok.dark}
            />
            <MiniStat
              label={t("Memenuhi KKM")}
              value={stats.examsPublished > 0 ? `${stats.examsPassedCount}/${stats.examsPublished}` : "—"}
              color={C.ok.dark}
            />
          </div>
          <div className="overflow-x-auto rounded-xl" style={{ border: `1px solid ${C.base.borderLight}` }}>
            <table className="w-full text-xs">
              <thead>
                <tr style={{ background: "#0D1B2A", color: "#FFFFFF" }}>
                  <th className="px-3 py-2 text-center font-semibold w-10">No</th>
                  <th className="px-3 py-2 text-left font-semibold">{t("Nama Ujian")}</th>
                  <th className="px-3 py-2 text-left font-semibold">{t("Mata Pelajaran")}</th>
                  <th className="px-3 py-2 text-center font-semibold">{t("Tanggal")}</th>
                  <th className="px-3 py-2 text-center font-semibold">KKM</th>
                  <th className="px-3 py-2 text-center font-semibold">{t("Nilai")}</th>
                  <th className="px-3 py-2 text-center font-semibold">{t("Keterangan")}</th>
                </tr>
              </thead>
              <tbody>
                {exams.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-5 text-center italic" style={{ color: C.base.textMuted }}>
                      {t("Belum ada hasil ujian")}
                    </td>
                  </tr>
                ) : (
                  exams.map((r, idx) => {
                    const grade = gradeFromScore(r.score);
                    const passed = r.score >= r.passingScore;
                    return (
                      <tr key={`${r.id}-${idx}`} style={{ borderTop: `1px solid ${C.base.borderLight}`, background: idx % 2 === 1 ? C.base.surfaceMuted : "transparent" }}>
                        <td className="px-3 py-2 text-center tabular-nums" style={{ color: C.base.textMuted }}>{idx + 1}</td>
                        <td className="px-3 py-2 font-medium" style={{ color: C.base.text }}>
                          {r.title}
                          {r.attemptNumber > 1 ? ` (${t("Percobaan ke-{n}", { n: r.attemptNumber })})` : ""}
                        </td>
                        <td className="px-3 py-2" style={{ color: C.base.textMuted }}>{r.subjectName}</td>
                        <td className="px-3 py-2 text-center tabular-nums" style={{ color: C.base.textMuted }}>{formatDate(r.dateIso, lang)}</td>
                        <td className="px-3 py-2 text-center tabular-nums" style={{ color: C.base.textMuted }}>{r.passingScore}</td>
                        <td className="px-3 py-2 text-center font-semibold tabular-nums" style={{ color: C.base.text }}>
                          {r.resultsPublished ? `${r.score} (${grade})` : t("Menunggu Rilis")}
                        </td>
                        <td className="px-3 py-2 text-center" style={{ color: !r.resultsPublished ? C.warn.dark : passed ? C.ok.dark : C.warn.dark }}>
                          {!r.resultsPublished ? t("Nilai sedang ditahan oleh guru atau admin") : passed ? t("Memenuhi KKM") : t("Di bawah KKM")}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* HALAMAN 3 — MODUL BELAJAR */}
        <section
          className="smartcbt-page-break rounded-2xl p-5 space-y-4"
          style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
        >
          <SheetHeader
            student={student}
            dateLabel={dateLabel}
            pageTag={t("Halaman 3 · Modul Belajar")}
            title={t("3. Ringkasan Progres Modul Belajar")}
            subtitle={t("Rekap keterbacaan materi ajar, estimasi durasi belajar, dan status penyelesaian modul.")}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <MiniStat label={t("Total Modul")} value={String(stats.modulesTotal)} />
            <MiniStat label={t("Modul Selesai")} value={String(stats.modulesCompleted)} color={C.ok.dark} />
            <MiniStat label={t("Sedang Dibaca")} value={String(stats.modulesInProgress)} color={C.brand.main} />
            <MiniStat label={t("Rata-rata Progres")} value={`${stats.modulesAvgPercent}%`} color={C.purple.main} />
          </div>
          <div className="overflow-x-auto rounded-xl" style={{ border: `1px solid ${C.base.borderLight}` }}>
            <table className="w-full text-xs">
              <thead>
                <tr style={{ background: C.ok.main, color: "#FFFFFF" }}>
                  <th className="px-3 py-2 text-center font-semibold w-10">No</th>
                  <th className="px-3 py-2 text-left font-semibold">{t("Judul Modul")}</th>
                  <th className="px-3 py-2 text-left font-semibold">{t("Mata Pelajaran")}</th>
                  <th className="px-3 py-2 text-center font-semibold">{t("Estimasi")}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t("Progres")}</th>
                  <th className="px-3 py-2 text-center font-semibold">{t("Status")}</th>
                </tr>
              </thead>
              <tbody>
                {modules.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-5 text-center italic" style={{ color: C.base.textMuted }}>
                      {t("Belum ada modul")}
                    </td>
                  </tr>
                ) : (
                  modules.map((m, idx) => {
                    const pct = m.completed ? 100 : Math.max(0, Math.min(100, Math.round(Number(m.max_scroll_percent) || 0)));
                    const done = !!m.completed || pct >= 99;
                    const mins = Number(m.estimated_minutes) || 0;
                    const statusLabel = done ? t("Selesai") : pct > 0 ? t("Sedang Dibaca") : t("Belum Dibuka");
                    return (
                      <tr key={m.id} style={{ borderTop: `1px solid ${C.base.borderLight}`, background: idx % 2 === 1 ? C.base.surfaceMuted : "transparent" }}>
                        <td className="px-3 py-2 text-center tabular-nums" style={{ color: C.base.textMuted }}>{idx + 1}</td>
                        <td className="px-3 py-2 font-medium" style={{ color: C.base.text }}>{m.title}</td>
                        <td className="px-3 py-2" style={{ color: C.base.textMuted }}>{m.subject_name || "Umum"}</td>
                        <td className="px-3 py-2 text-center tabular-nums" style={{ color: C.base.textMuted }}>
                          {mins > 0 ? `${mins} ${t("menit")}` : "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums" style={{ color: C.base.text }}>{pct}%</td>
                        <td className="px-3 py-2 text-center" style={{ color: done ? C.ok.dark : pct > 0 ? C.brand.dark : C.base.textMuted }}>
                          {statusLabel}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Modal>
  );
}

function SheetHeader({
  student,
  dateLabel,
  pageTag,
  title,
  subtitle,
}: {
  student: StudentSummaryStudentInfo;
  dateLabel: string;
  pageTag: string;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="space-y-3">
      <div
        className="rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2"
        style={{ background: "#0D1B2A", color: "#FFFFFF" }}
      >
        <div>
          <div className="font-bold text-sm uppercase tracking-wide">
            {student.institution || "SMK TEKNOLOGI"}
          </div>
          <div className="text-[11px]" style={{ color: "rgba(226,232,240,0.8)" }}>
            {student.fullName} · {student.className || "—"}
            {student.studentNumber ? ` · NIS ${student.studentNumber}` : ""} · {dateLabel}
          </div>
        </div>
        <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "#93C5FD" }}>
          {pageTag}
        </span>
      </div>
      <div>
        <h3 className="font-bold text-base" style={{ color: C.base.text, fontFamily: "var(--font-serif)" }}>
          {title}
        </h3>
        <p className="text-xs mt-0.5" style={{ color: C.base.textMuted }}>
          {subtitle}
        </p>
      </div>
    </div>
  );
}

function MiniStat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div
      className="rounded-xl px-3 py-2.5"
      style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.border}` }}
    >
      <div className="text-[11px] truncate" style={{ color: C.base.textMuted }}>{label}</div>
      <div className="text-base font-bold mt-0.5 tabular-nums" style={{ color: color ?? C.base.text, fontFamily: "var(--font-serif)" }}>
        {value}
      </div>
    </div>
  );
}
