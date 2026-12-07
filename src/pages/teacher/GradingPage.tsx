import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router";
import {
  AlertTriangle,
  Check,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Flag,
  Printer,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useI18n } from "../../i18n";
import { C, S } from "../../styles/tokens";
import { Btn, Modal, Notice, controlStyle } from "../../components/ui";
import { AiProviderActiveBadge } from "../../components/AiProviderWidget";
import {
  fetchGradingExams,
  fetchGrading,
  fetchGradingAnalysis,
  fetchExamEssays,
  saveEssayGrade,
  gradeEssayWithAi,
  exportExamResults,
  downloadFromBase64,
  gradeExamEssaysWithAi,
  publishExamResults,
  fetchRetakeRequests,
  approveExamRetake,
  rejectExamRetake,
  grantExamRetake,
  type AnalysisRow,
  type EssayAnswerRow,
  type EssayGradeResult,
  type AiEssayGradeResult,
  type AiEssayBatchGradeResult,
  type RetakeRequestRow,
  type RetakeRequestType,
} from "../../lib/api";

/** Strip HTML tags from rich-text soal content for plain display. */
function stripTags(s: string): string {
  return (s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/** Turn a stored essay student_response into readable text. */
function essayText(raw: any): string {
  if (raw == null) return "";
  let obj: any = raw;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return obj;
    }
  }
  if (obj && typeof obj === "object") return obj.text ?? JSON.stringify(obj);
    return String(obj);
}

interface GradeResult {
  id: string;
  name: string;
  nis: string;
  className: string;
  gradeLevel: string;
  examTitle: string;
  score: number;
  correct: number;
  wrong: number;
  essayScore: number;
  essayMax: number;
  duration: string;
  status: "auto_graded" | "needs_manual" | "complete";
  passingScore: number;
  attemptNumber: number;
  submitReason?: string | null;
  retakeStatus?: string | null;
}

interface ItemAnalysis {
  no: number;
  type: string;
  topic: string;
  correct: number;
  total: number;
  tk: number;
  db: number;
  tkCategory: "easy" | "medium" | "hard";
  dbCategory: "poor" | "acceptable" | "good" | "excellent";
}

function formatDuration(started?: string | null, submitted?: string | null): string {
  if (!started || !submitted) return "—";
  const ms = new Date(submitted).getTime() - new Date(started).getTime();
  if (ms <= 0) return "—";
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function csvCell(value: unknown): string {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

/** Map a grading DB row to the UI GradeResult model. */
function mapDbResult(row: any): GradeResult {
  const essayMax = Number(row.essay_max) || 0;
  const essayScore = Number(row.essay_score) || 0;
  const graded = row.grade_status === "graded";
  const status: GradeResult["status"] = essayMax > 0 && !graded
    ? "needs_manual"
    : graded
    ? "complete"
    : "auto_graded";
  return {
    id: row.session_id,
    name: row.full_name,
    nis: row.student_number ?? "—",
    className: row.class_name || "—",
    gradeLevel: row.grade_level || "—",
    examTitle: row.exam_title || "—",
    score: Math.round(Number(row.total_score) || 0),
    correct: Number(row.correct_count) || 0,
    wrong: Number(row.wrong_count) || 0,
    essayScore,
    essayMax,
    duration: formatDuration(row.started_at, row.submitted_at),
    status,
    passingScore: Number(row.passing_score ?? 75),
    attemptNumber: Number(row.attempt_number || 1),
    submitReason: row.submit_reason ?? null,
    retakeStatus: row.retake_status ?? null,
  };
}

function mapAnalysisType(t: string): string {
  switch (t) {
    case "single_choice": return "Single";
    case "multiple_choice": return "Multiple";
    case "true_false": return "True/False";
    case "matching": return "Matching";
    case "essay": return "Essay";
    default: return t;
  }
}

/** Map a DB item-analysis row to the UI ItemAnalysis model. */
function mapDbAnalysis(row: AnalysisRow, idx: number): ItemAnalysis {
  const total = Number(row.answered_count) || 0;
  const correct = Number(row.correct_count) || 0;
  const tk = total > 0 ? correct / total : 0;
  const tkCategory: ItemAnalysis["tkCategory"] =
    tk >= 0.7 ? "easy" : tk >= 0.3 ? "medium" : "hard";
  const db = 0; // discriminated using upper/lower 27% groups — requires more sessions
  const dbCategory: ItemAnalysis["dbCategory"] =
    db < 0.2 ? "poor" : db < 0.3 ? "acceptable" : db < 0.4 ? "good" : "excellent";
  return {
    no: idx + 1,
    type: mapAnalysisType(String(row.question_type ?? "single_choice")),
    topic: (row.content ?? "").replace(/<[^>]*>/g, "").slice(0, 60) || "—",
    correct,
    total,
    tk: Number(tk.toFixed(2)),
    db,
    tkCategory,
    dbCategory,
  };
}

const tkColor: Record<string, { bg: string; text: string }> = {
  easy: { bg: C.warn.bg, text: C.warn.dark },
  medium: { bg: C.brand.bg, text: C.brand.dark },
  hard: { bg: C.danger.bgLight, text: C.danger.text },
};

const dbColor: Record<string, { bg: string; text: string }> = {
  poor: { bg: C.danger.bgLight, text: C.danger.text },
  acceptable: { bg: C.warn.bg, text: C.warn.dark },
  good: { bg: C.ok.bg, text: C.ok.dark },
  excellent: { bg: C.ok.bgLight, text: C.ok.dark },
};

function ScoreBar({ value, max = 100, color }: { value: number; max?: number; color: string }) {
  const pct = (value / max) * 100;
  return (
    <div className="flex items-center gap-2 min-w-[80px]">
      <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: C.base.surfaceSoft }}>
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="text-xs w-7 text-right tabular-nums" style={{ color: C.base.textMuted }}>
        {value}
      </span>
    </div>
  );
}

export default function GradingPage() {
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  const initialExamId = searchParams.get("examId") || "";
  const rawTab = searchParams.get("tab");
  const initialTab: "results" | "essay" | "analysis" | "retakes" =
    rawTab === "essay" || rawTab === "analysis" || rawTab === "retakes" ? rawTab : "results";
  const [activeTab, setActiveTab] = useState<"results" | "essay" | "analysis" | "retakes">(initialTab);
  const [examOptions, setExamOptions] = useState<{ id: string; title: string; resultsPublished: boolean; passingScore: number }[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string | "">(initialExamId);
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishMsg, setPublishMsg] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [essays, setEssays] = useState<EssayAnswerRow[]>([]);
  const [essayInputs, setEssayInputs] = useState<Record<string, string>>({});
  const [essaySavingId, setEssaySavingId] = useState<string | null>(null);
  const [essayAiLoadingId, setEssayAiLoadingId] = useState<string | null>(null);
  const [essayMsg, setEssayMsg] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [sortKey, setSortKey] = useState<"name" | "score" | "class" | "exam" | "status">("score");
  const [results, setResults] = useState<GradeResult[]>([]);
  const [itemAnalysis, setItemAnalysis] = useState<ItemAnalysis[]>([]);
  const [retakeRequests, setRetakeRequests] = useState<RetakeRequestRow[]>([]);
  const [retakeFilterStatus, setRetakeFilterStatus] = useState<"all" | "pending" | "approved" | "completed" | "rejected">("all");
  const [retakeMsg, setRetakeMsg] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [retakeReview, setRetakeReview] = useState<{ request: RetakeRequestRow; mode: "approve" | "reject" } | null>(null);
  const [retakeReviewNote, setRetakeReviewNote] = useState("");
  const [retakeExtraMinutes, setRetakeExtraMinutes] = useState("0");
  const [grantRow, setGrantRow] = useState<GradeResult | null>(null);
  const [grantType, setGrantType] = useState<RetakeRequestType>("remedial");
  const [grantReason, setGrantReason] = useState("");
  const [grantExtraMinutes, setGrantExtraMinutes] = useState("0");
  const [retakeBusy, setRetakeBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);
  const [excelError, setExcelError] = useState<string | null>(null);
  const [essayAiBatchLoading, setEssayAiBatchLoading] = useState(false);
  const [filters, setFilters] = useState({
    student: "",
    className: "",
    examTitle: "",
    status: "all",
  });
  const [essayFilters, setEssayFilters] = useState({
    student: "",
    className: "",
    status: "all",
    sort: "pending",
  });

  /** Download the server-generated Excel workbook for the selected exam. */
  const exportExcel = async () => {
    if (!selectedExamId) return;
    setExcelBusy(true);
    setExcelError(null);
    try {
      const result = await exportExamResults({ examId: selectedExamId, format: "excel" });
      downloadFromBase64(result);
    } catch (err: any) {
      setExcelError(err?.message || t("Gagal mengekspor hasil ujian."));
    } finally {
      setExcelBusy(false);
    }
  };

  // Load the list of gradable exams once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const exams = await fetchGradingExams();
        if (cancelled) return;
        const options = exams.map((e: any) => ({
          id: e.id,
          title: e.title,
          resultsPublished: e.results_published !== false && e.results_published !== 0,
          passingScore: Number(e.passing_score ?? 75),
        }));
        setExamOptions(options);
        if (options.length > 0) {
          const matched = initialExamId && options.some((o: any) => o.id === initialExamId);
          setSelectedExamId(matched ? initialExamId : options[0].id);
        } else {
          setLoading(false);
        }
      } catch (err: any) {
        if (!cancelled) {
          setLoadError(err.message || t("Failed to load grading exams"));
          setLoading(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [initialExamId]);

    // Load results + item analysis + essay answers + retake requests for the selected exam.
  // Returns a cancellation token consumed by the effect's cleanup.
  const loadData = useCallback(
    (sid: string): { cancelled: boolean } => {
      const token = { cancelled: false };
      setLoading(true);
      setLoadError(null);
      (async () => {
        try {
          const [rows, analysisRows, essayRows, retakeRows] = await Promise.all([
            fetchGrading(sid),
            fetchGradingAnalysis(sid),
            fetchExamEssays(sid),
            fetchRetakeRequests({ examId: sid }).catch(() => [] as RetakeRequestRow[]),
          ]);
          if (token.cancelled) return;
          setResults(rows.map(mapDbResult));
          setItemAnalysis(analysisRows.map(mapDbAnalysis));
          setEssays(essayRows);
          setRetakeRequests(retakeRows);
          setEssayMsg(null);
        } catch (err: any) {
          if (!token.cancelled)
            setLoadError(err.message || t("Failed to load grading data"));
        } finally {
          if (!token.cancelled) setLoading(false);
        }
      })();
      return token;
    },
    []
  );

  useEffect(() => {
    if (!selectedExamId) return;
    const token = loadData(selectedExamId);
    return () => {
      token.cancelled = true;
    };
  }, [selectedExamId, loadData]);

  /** Suggest and persist an AI score for a single essay answer. */
  const gradeEssayAi = async (e: EssayAnswerRow) => {
    setEssayAiLoadingId(e.answer_id);
    setEssayMsg(null);
    try {
      const res: AiEssayGradeResult = await gradeEssayWithAi(e.answer_id);
      const feedback = res.aiFeedback ? ` ${res.aiFeedback}` : "";
      setEssayMsg({
        type: "ok",
        text: `${t("AI memberi skor")} ${res.score}/${res.max}.${feedback} ${t("Status")}: ${res.result?.grade_status ?? "-"}`,
      });
      setEssayInputs((p) => ({ ...p, [e.answer_id]: String(res.score) }));
      await loadData(selectedExamId);
    } catch (err: any) {
      setEssayMsg({ type: "error", text: err.message || t("AI gagal menilai jawaban esai.") });
    } finally {
      setEssayAiLoadingId(null);
    }
  };

  /** Grade all submitted essay answers for the currently selected exam with AI. */
  const gradeAllEssayAi = async () => {
    if (!selectedExamId) return;
    setEssayAiBatchLoading(true);
    setEssayMsg(null);
    try {
      const res: AiEssayBatchGradeResult = await gradeExamEssaysWithAi(selectedExamId);
      if (res.graded > 0) {
        setEssayMsg({ type: "ok", text: `${t("AI menilai semua jawaban esai yang dikumpulkan")}: ${res.graded}/${res.total}.` });
      } else {
        setEssayMsg({ type: "ok", text: t("Tidak ada jawaban esai yang perlu dinilai AI untuk ujian ini.") });
      }
      await loadData(selectedExamId);
    } catch (err: any) {
      setEssayMsg({ type: "error", text: err.message || t("AI gagal menilai jawaban esai secara massal.") });
    } finally {
      setEssayAiBatchLoading(false);
    }
  };

  /** Persist a teacher's essay score, then refresh everything. */
  const saveEssay = async (e: EssayAnswerRow) => {
    const raw = essayInputs[e.answer_id];
    const score = Number(raw);
    if (!Number.isFinite(score)) {
      setEssayMsg({ type: "error", text: t("Skor harus berupa angka.") });
      return;
    }
    setEssaySavingId(e.answer_id);
    setEssayMsg(null);
    try {
      const res: EssayGradeResult = await saveEssayGrade(e.answer_id, score);
      setEssayMsg({
        type: "ok",
        text: `${t("Nilai disimpan")} (${res.score}/${res.max}${
          res.clamped ? t(", dikikat ke nilai maksimum soal") : ""
        }). ${t("Status")}: ${res.result?.grade_status ?? "-"}`,
      });
      setEssayInputs((p) => {
        const next = { ...p };
        delete next[e.answer_id];
        return next;
      });
      await loadData(selectedExamId);
    } catch (err: any) {
      setEssayMsg({ type: "error", text: err.message || t("Gagal menyimpan nilai.") });
    } finally {
      setEssaySavingId(null);
    }
  };

  const uniqueClassNames = Array.from(new Set(results.map((r) => r.className).filter(Boolean)));
  const uniqueExamTitles = Array.from(new Set(results.map((r) => r.examTitle).filter(Boolean)));

  const filteredResults = results.filter((r) => {
    const studentMatch = r.name.toLowerCase().includes(filters.student.trim().toLowerCase());
    const classMatch = !filters.className || r.className.toLowerCase().includes(filters.className.trim().toLowerCase());
    const examMatch = !filters.examTitle || r.examTitle.toLowerCase().includes(filters.examTitle.trim().toLowerCase());
    const statusMatch = filters.status === "all" || r.status === filters.status;
    return studentMatch && classMatch && examMatch && statusMatch;
  });

  const sorted = [...filteredResults].sort((a, b) => {
    if (sortKey === "score") return b.score - a.score;
    if (sortKey === "name") return a.name.localeCompare(b.name);
    if (sortKey === "class") return a.className.localeCompare(b.className) || a.name.localeCompare(b.name);
    if (sortKey === "exam") return a.examTitle.localeCompare(b.examTitle) || a.name.localeCompare(b.name);
    if (sortKey === "status") return a.status.localeCompare(b.status) || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name);
  });

  const selectedExamOption = examOptions.find((exam) => exam.id === selectedExamId);
  const selectedExamTitle = selectedExamOption?.title ?? t("Exam Results");
  const selectedExamPublished = selectedExamOption?.resultsPublished !== false;
  const selectedExamKkm = selectedExamOption?.passingScore ?? 75;

  const avgScore = results.length ? Math.round(results.reduce((a, r) => a + r.score, 0) / results.length) : 0;
  const highest = results.length ? Math.max(...results.map((r) => r.score)) : 0;
  const lowest = results.length ? Math.min(...results.map((r) => r.score)) : 0;
  const passing = results.filter((r) => r.score >= selectedExamKkm).length;

  const uniqueEssayClassNames = Array.from(
    new Set(
      essays
        .map((e) => e.class_name)
        .filter((value): value is string => Boolean(value && typeof value === "string"))
    )
  );

  const filteredEssays = essays.filter((e) => {
    const studentMatch = e.full_name.toLowerCase().includes(essayFilters.student.trim().toLowerCase());
    const classMatch = !essayFilters.className || String(e.class_name || "").toLowerCase().includes(essayFilters.className.trim().toLowerCase());
    const statusMatch =
      essayFilters.status === "all" ||
      (essayFilters.status === "pending" && e.score_obtained == null) ||
      (essayFilters.status === "graded" && e.score_obtained != null);
    return studentMatch && classMatch && statusMatch;
  });

  // Essay answers pending grading, shown first, then already-graded ones.
  const pendingEssays = essays.filter((e) => e.score_obtained == null);
  const displayEssays = [...filteredEssays].sort((a, b) => {
    const pa = a.score_obtained == null ? 0 : 1;
    const pb = b.score_obtained == null ? 0 : 1;
    if (pa !== pb) return pa - pb;
    if (essayFilters.sort === "name") return a.full_name.localeCompare(b.full_name);
    if (essayFilters.sort === "class") return String(a.class_name || "").localeCompare(String(b.class_name || "")) || a.full_name.localeCompare(b.full_name);
    if (essayFilters.sort === "graded") return Number(b.score_obtained ?? -1) - Number(a.score_obtained ?? -1);
    return a.full_name.localeCompare(b.full_name);
  });

  const pendingRetakesCount = retakeRequests.filter((r) => r.status === "pending").length;
  const filteredRetakeRequests = retakeRequests.filter((r) =>
    retakeFilterStatus === "all" ? true : r.status === retakeFilterStatus,
  );

  const openRetakeReview = (request: RetakeRequestRow, mode: "approve" | "reject") => {
    setRetakeMsg(null);
    setRetakeReview({ request, mode });
    setRetakeReviewNote("");
    setRetakeExtraMinutes("0");
  };

  const handleConfirmRetakeReview = async () => {
    if (!retakeReview || !selectedExamId) return;
    setRetakeBusy(true);
    setRetakeMsg(null);
    try {
      if (retakeReview.mode === "approve") {
        await approveExamRetake(retakeReview.request.id, {
          reviewNote: retakeReviewNote.trim() || undefined,
          extraTimeMinutes: Math.max(0, Number(retakeExtraMinutes) || 0),
        });
        setRetakeMsg({
          type: "ok",
          text: t("Permohonan ulangi ujian \"{name}\" disetujui. Sesi siswa telah dibuka kembali.", {
            name: retakeReview.request.student_name ?? "siswa",
          }),
        });
      } else {
        await rejectExamRetake(retakeReview.request.id, {
          reviewNote: retakeReviewNote.trim() || undefined,
        });
        setRetakeMsg({
          type: "ok",
          text: t("Permohonan ulangi ujian \"{name}\" ditolak.", {
            name: retakeReview.request.student_name ?? "siswa",
          }),
        });
      }
      setRetakeReview(null);
      loadData(selectedExamId);
    } catch (err: any) {
      setRetakeMsg({ type: "error", text: err?.message || t("Gagal memproses permohonan ulangi ujian.") });
    } finally {
      setRetakeBusy(false);
    }
  };

  const openGrantRetakeModal = (row: GradeResult) => {
    const autoSubmitted =
      row.submitReason === "time_up" ||
      row.submitReason === "anticheat" ||
      row.submitReason === "force_submit";
    setRetakeMsg(null);
    setGrantRow(row);
    setGrantType(autoSubmitted ? "technical_issue" : "remedial");
    setGrantReason(
      autoSubmitted
        ? t("Kendala teknis / submit otomatis saat ujian")
        : t("Kesempatan remidial / ulangi ujian (nilai di bawah KKM)"),
    );
    setGrantExtraMinutes("0");
  };

  const handleConfirmGrantRetake = async () => {
    if (!grantRow || !selectedExamId) return;
    setRetakeBusy(true);
    setRetakeMsg(null);
    try {
      await grantExamRetake({
        sessionId: grantRow.id,
        requestType: grantType,
        reason: grantReason.trim() || undefined,
        extraTimeMinutes: Math.max(0, Number(grantExtraMinutes) || 0),
      });
      setRetakeMsg({
        type: "ok",
        text: t("Kesempatan ulangi ujian untuk \"{name}\" telah dibuka.", { name: grantRow.name }),
      });
      setGrantRow(null);
      loadData(selectedExamId);
    } catch (err: any) {
      setRetakeMsg({ type: "error", text: err?.message || t("Gagal membuka kesempatan ulangi ujian.") });
    } finally {
      setRetakeBusy(false);
    }
  };

  const distribution = [
    { label: "A (90–100)", count: results.filter((r) => r.score >= 90).length, color: "#059669" },
    { label: "B (80–89)", count: results.filter((r) => r.score >= 80 && r.score < 90).length, color: "#1D4ED8" },
    { label: "C (70–79)", count: results.filter((r) => r.score >= 70 && r.score < 80).length, color: "#D97706" },
    { label: "D (60–69)", count: results.filter((r) => r.score >= 60 && r.score < 70).length, color: "#DC2626" },
    { label: "E (<60)", count: results.filter((r) => r.score < 60).length, color: "#94a3b8" },
  ];
  const maxCount = Math.max(...distribution.map((d) => d.count), 1);

  const togglePublishResults = async () => {
    if (!selectedExamId || !selectedExamOption) return;
    const next = !selectedExamPublished;
    setPublishBusy(true);
    setPublishMsg(null);
    try {
      const res = await publishExamResults(selectedExamId, next);
      setExamOptions((prev) =>
        prev.map((opt) => (opt.id === selectedExamId ? { ...opt, resultsPublished: res.resultsPublished } : opt))
      );
      setPublishMsg({
        type: "ok",
        text: res.resultsPublished
          ? t("Nilai ujian telah dirilis dan kini dapat dilihat oleh siswa.")
          : t("Nilai ujian ditahan — siswa hanya melihat status menunggu rilis."),
      });
    } catch (err: any) {
      setPublishMsg({ type: "error", text: err?.message || t("Gagal mengubah status rilis nilai.") });
    } finally {
      setPublishBusy(false);
    }
  };

  const exportCsv = () => {
    const header = [t("Student"), t("Student Number"), t("Score"), t("Correct"), t("Wrong"), t("Essay Score"), t("Essay Maximum"), t("Duration"), t("Status")];
    const rows = sorted.map((row) => [
      row.name,
      row.nis,
      row.score,
      row.correct,
      row.wrong,
      row.essayScore,
      row.essayMax,
      row.duration,
      row.status,
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selectedExamTitle.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "exam-results"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    setPrintPreviewOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold" style={{ color: C.base.text, fontFamily: "var(--font-serif)" }}>
              {t("Grading & Analysis")}
            </h1>
            {selectedExamId && (
              <span
                className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full"
                style={{
                  background: selectedExamPublished ? C.ok.bg : C.warn.bg,
                  color: selectedExamPublished ? C.ok.dark : C.warn.dark,
                }}
              >
                {selectedExamPublished ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                {selectedExamPublished ? t("Nilai Dirilis") : t("Nilai Ditahan")}
              </span>
            )}
          </div>
          <p className="text-sm mt-0.5" style={{ color: C.base.textMuted }}>
            {t("Automated grading · Item analysis (Tingkat Kesukaran & Daya Beda)")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={selectedExamId}
            onChange={(e) => {
              setSelectedExamId(e.target.value);
              setPublishMsg(null);
            }}
            className="px-3 py-2 rounded-xl text-base sm:text-sm outline-none min-h-[42px]"
            style={{ border: `1px solid ${C.base.border}`, background: C.base.surface, color: C.base.text, boxShadow: S.inset }}
          >
            {examOptions.length === 0 ? (
              <option value="">{t("No exams available")}</option>
            ) : (
              examOptions.map((exam) => (
                <option key={exam.id} value={exam.id}>{exam.title}</option>
              ))
            )}
          </select>
          <button
            type="button"
            onClick={togglePublishResults}
            disabled={!selectedExamId || publishBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold border transition-all cbt-row-hover disabled:opacity-50 min-h-[42px]"
            style={{
              borderColor: selectedExamPublished ? C.warn.border : C.ok.border,
              color: selectedExamPublished ? C.warn.dark : C.ok.dark,
              background: selectedExamPublished ? C.warn.bgLight : C.ok.bgLight,
              boxShadow: S.control,
            }}
          >
            {selectedExamPublished ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            {publishBusy
              ? t("Memproses…")
              : selectedExamPublished
                ? t("Tahan Nilai")
                : t("Rilis Nilai")}
          </button>
          <button
            type="button"
            onClick={exportPdf}
            disabled={!selectedExamId || results.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium border transition-all cbt-row-hover disabled:opacity-50 min-h-[42px]"
            style={{ borderColor: C.base.border, color: C.base.textBody, background: C.base.surface, boxShadow: S.control }}
          >
            <Printer className="w-4 h-4" />
            {t("Export PDF")}
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!selectedExamId || results.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium border transition-all cbt-row-hover disabled:opacity-50 min-h-[42px]"
            style={{ borderColor: C.base.border, color: C.base.textBody, background: C.base.surface, boxShadow: S.control }}
          >
            <Download className="w-4 h-4" />
            {t("Export CSV")}
          </button>
          <button
            type="button"
            onClick={exportExcel}
            disabled={!selectedExamId || excelBusy}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition-all hover:opacity-90 disabled:opacity-50 min-h-[42px]"
            style={{ background: C.ok.main, color: "#FFFFFF", boxShadow: S.btnSuccess }}
          >
            <FileSpreadsheet className="w-4 h-4" />
            {excelBusy ? t("Menyiapkan file…") : t("Export Excel")}
          </button>
        </div>
      </div>

      {publishMsg && <Notice type={publishMsg.type}>{publishMsg.text}</Notice>}
      {retakeMsg && <Notice type={retakeMsg.type}>{retakeMsg.text}</Notice>}

      {/* Excel export error */}
      {excelError && (
        <div
          className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm"
          style={{ background: C.danger.bgLight, color: C.danger.text, border: `1px solid ${C.danger.border}` }}
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{excelError}</span>
        </div>
      )}

      {/* Stats row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: t("Class Average"), value: avgScore, suffix: "/100", color: avgScore >= selectedExamKkm ? C.ok.main : C.warn.main },
          { label: t("Highest Score"), value: highest, suffix: "/100", color: C.brand.dark },
          { label: t("Lowest Score"), value: lowest, suffix: "/100", color: C.danger.text },
          { label: `${t("Pass Rate")} (KKM ${selectedExamKkm})`, value: passing, suffix: `/${results.length}`, color: results.length > 0 && passing / results.length >= 0.8 ? C.ok.main : C.warn.main },
        ].map((s) => (
          <div
            key={s.label}
            className="cbt-card rounded-2xl p-4 sm:p-5 text-center"
            style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
          >
            <div className="text-3xl font-bold tabular-nums" style={{ color: s.color, fontFamily: "var(--font-serif)" }}>
              {s.value}
              <span className="text-base font-normal" style={{ color: C.base.textFaint }}>{s.suffix}</span>
            </div>
            <div className="text-xs mt-1" style={{ color: C.base.textMuted }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Grade distribution chart */}
      <div className="cbt-card rounded-2xl p-5" style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}>
        <div className="text-sm font-semibold mb-4" style={{ color: C.base.text }}>{t("Grade Distribution")}</div>
        <div className="flex items-end gap-3 sm:gap-4 h-28">
          {distribution.map((d) => (
            <div key={d.label} className="flex-1 flex flex-col items-center gap-1.5">
              <div className="text-xs font-semibold tabular-nums" style={{ color: C.base.text }}>{d.count}</div>
              <div
                className="w-full rounded-t-lg transition-all"
                style={{
                  height: `${Math.max((d.count / maxCount) * 80, d.count > 0 ? 6 : 0)}px`,
                  background: d.color,
                  opacity: d.count === 0 ? 0.2 : 1,
                }}
              />
              <div className="text-[11px] sm:text-xs text-center leading-tight" style={{ color: C.base.textMuted }}>{d.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 rounded-xl p-1 overflow-x-auto max-w-full w-fit" style={{ background: C.base.surfaceSoft, border: `1px solid ${C.base.border}` }}>
        {(["results", "essay", "analysis", "retakes"] as const).map((tab) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className="px-4 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all whitespace-nowrap min-h-[38px]"
              style={{
                background: active ? C.base.surface : "transparent",
                color: active ? C.base.text : C.base.textMuted,
                boxShadow: active ? S.control : "none",
              }}
            >
              {tab === "results"
                ? t("All Results")
                : tab === "essay"
                  ? t("Manual Grading")
                  : tab === "analysis"
                    ? t("Item Analysis (Analis Butir)")
                    : `${t("Permintaan Remidial")}${pendingRetakesCount > 0 ? ` (${pendingRetakesCount})` : ""}`}
            </button>
          );
        })}
      </div>

      {/* Results table */}
      {activeTab === "results" && (
        <div className="space-y-4">
          <div className="cbt-card rounded-2xl p-4" style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}>
            <div className="flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[160px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Nama Siswa")}</label>
                <input
                  value={filters.student}
                  onChange={(e) => setFilters((p) => ({ ...p, student: e.target.value }))}
                  placeholder={t("Cari nama")}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                />
              </div>
              <div className="flex-1 min-w-[140px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Kelas")}</label>
                <select
                  value={filters.className}
                  onChange={(e) => setFilters((p) => ({ ...p, className: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                >
                  <option value="">{t("Semua Kelas")}</option>
                  {uniqueClassNames.map((cls) => <option key={cls} value={cls}>{cls}</option>)}
                </select>
              </div>
              <div className="flex-1 min-w-[150px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Nama Ujian")}</label>
                <select
                  value={filters.examTitle}
                  onChange={(e) => setFilters((p) => ({ ...p, examTitle: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                >
                  <option value="">{t("Semua Ujian")}</option>
                  {uniqueExamTitles.map((exam) => <option key={exam} value={exam}>{exam}</option>)}
                </select>
              </div>
              <div className="flex-1 min-w-[130px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Status")}</label>
                <select
                  value={filters.status}
                  onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                >
                  <option value="all">{t("Semua")}</option>
                  <option value="complete">{t("Selesai")}</option>
                  <option value="needs_manual">{t("Butuh Manual")}</option>
                  <option value="auto_graded">{t("Auto Graded")}</option>
                </select>
              </div>
              <div className="flex-1 min-w-[130px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Urutkan")}</label>
                <select
                  value={sortKey}
                  onChange={(e) => setSortKey(e.target.value as "name" | "score" | "class" | "exam" | "status")}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                >
                  <option value="score">{t("Skor")}</option>
                  <option value="name">{t("Nama")}</option>
                  <option value="class">{t("Kelas")}</option>
                  <option value="exam">{t("Nama Ujian")}</option>
                  <option value="status">{t("Status")}</option>
                </select>
              </div>
              <button
                onClick={() => setFilters({ student: "", className: "", examTitle: "", status: "all" })}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border transition-all cbt-row-hover min-h-[40px]"
                style={{ borderColor: C.base.border, color: C.base.textBody, background: C.base.surface }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t("Reset Filter")}
              </button>
            </div>
          </div>

          <div className="cbt-card rounded-2xl overflow-hidden" style={{ border: `1px solid ${C.base.border}`, background: C.base.surface, boxShadow: S.card }}>
            {loading && (
              <div className="py-12 text-center text-sm" style={{ color: C.base.textFaint }}>
                {t("Loading grading results…")}
              </div>
            )}
            {!loading && loadError && (
              <div className="py-12 text-center text-sm" style={{ color: C.danger.text }}>
                {t("Failed to load grading results: {err}", { err: loadError })}
              </div>
            )}
            {!loading && !loadError && filteredResults.length === 0 && (
              <div className="py-12 text-center text-sm" style={{ color: C.base.textFaint }}>
                {t("No results yet for this exam.")}
              </div>
            )}
            {!loading && !loadError && filteredResults.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px]">
                  <thead>
                    <tr style={{ background: C.base.surfaceMuted, borderBottom: `1px solid ${C.base.border}` }}>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide" style={{ color: C.base.textMuted }}>
                        {t("Rank")}
                      </th>
                      <th
                        className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide cursor-pointer"
                        style={{ color: sortKey === "name" ? C.brand.dark : C.base.textMuted }}
                        onClick={() => setSortKey("name")}
                      >
                        {t("Student")} ↕
                      </th>
                      <th
                        className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide cursor-pointer"
                        style={{ color: sortKey === "score" ? C.brand.dark : C.base.textMuted }}
                        onClick={() => setSortKey("score")}
                      >
                        {t("Score")} ↕
                      </th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide" style={{ color: C.base.textMuted }}>{t("Correct / Wrong")}</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide" style={{ color: C.base.textMuted }}>{t("Essay")}</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide" style={{ color: C.base.textMuted }}>{t("Duration")}</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide" style={{ color: C.base.textMuted }}>{t("Status")}</th>
                      <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide" style={{ color: C.base.textMuted }}>{t("Aksi")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ background: C.base.surface, borderColor: C.base.borderLight }}>
                    {sorted.map((r, idx) => (
                      <tr key={r.id} className="cbt-row-hover transition-colors">
                        <td className="px-4 py-3.5 text-sm font-bold tabular-nums" style={{ color: idx < 3 ? [C.warn.main, C.base.textMuted, C.warn.main][idx] : C.base.textFaint }}>
                          #{idx + 1}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="text-sm font-medium" style={{ color: C.base.text }}>{r.name}</div>
                          <div className="text-xs tabular-nums" style={{ color: C.base.textFaint, fontFamily: "var(--font-mono)" }}>
                            {r.nis}
                            {r.attemptNumber > 1 ? ` · #${r.attemptNumber}` : ""}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            <span
                              className="text-lg font-bold tabular-nums"
                              style={{
                                color: r.score >= 90 ? C.ok.main : r.score >= r.passingScore ? C.base.text : C.danger.text,
                                fontFamily: "var(--font-serif)",
                              }}
                            >
                              {r.score}
                            </span>
                            <ScoreBar value={r.score} color={r.score >= 90 ? C.ok.main : r.score >= r.passingScore ? C.brand.main : C.danger.main} />
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5 text-sm tabular-nums">
                            <span className="inline-flex items-center gap-0.5" style={{ color: C.ok.dark }}><Check className="w-3.5 h-3.5" /> {r.correct}</span>
                            <span style={{ color: C.base.border }}>·</span>
                            <span className="inline-flex items-center gap-0.5" style={{ color: C.danger.text }}><X className="w-3.5 h-3.5" /> {r.wrong}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 tabular-nums">
                          <div className="text-sm" style={{ color: C.base.text }}>
                            {r.essayScore}/{r.essayMax}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-sm tabular-nums" style={{ color: C.base.textMuted, fontFamily: "var(--font-mono)" }}>
                          {r.duration}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-medium whitespace-nowrap"
                            style={
                              r.status === "complete"
                                ? { background: C.ok.bg, color: C.ok.dark }
                                : { background: C.warn.bg, color: C.warn.dark }
                            }
                          >
                            {r.status === "complete" ? <Check className="w-3 h-3" /> : <Flag className="w-3 h-3" />}
                            {r.status === "complete" ? t("Graded") : t("Manual Needed")}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <Btn size="sm" variant="amber" onClick={() => openGrantRetakeModal(r)}>
                            <RotateCcw className="w-3.5 h-3.5" />
                            {t("Ulangi Ujian")}
                          </Btn>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Essay grading */}
      {activeTab === "essay" && (
        <div className="space-y-4">
          <div className="cbt-card rounded-2xl p-4" style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}>
            <div className="flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[160px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Nama Siswa")}</label>
                <input
                  value={essayFilters.student}
                  onChange={(e) => setEssayFilters((p) => ({ ...p, student: e.target.value }))}
                  placeholder={t("Cari nama")}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                />
              </div>
              <div className="flex-1 min-w-[140px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Kelas")}</label>
                <select
                  value={essayFilters.className}
                  onChange={(e) => setEssayFilters((p) => ({ ...p, className: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                >
                  <option value="">{t("Semua Kelas")}</option>
                  {uniqueEssayClassNames.map((cls) => <option key={cls} value={cls}>{cls}</option>)}
                </select>
              </div>
              <div className="flex-1 min-w-[130px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Status")}</label>
                <select
                  value={essayFilters.status}
                  onChange={(e) => setEssayFilters((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                >
                  <option value="all">{t("Semua")}</option>
                  <option value="pending">{t("Belum Dinilai")}</option>
                  <option value="graded">{t("Sudah Dinilai")}</option>
                </select>
              </div>
              <div className="flex-1 min-w-[130px]">
                <label className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textMuted }}>{t("Urutkan")}</label>
                <select
                  value={essayFilters.sort}
                  onChange={(e) => setEssayFilters((p) => ({ ...p, sort: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl text-base sm:text-sm outline-none"
                  style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                >
                  <option value="pending">{t("Belum Dinilai")}</option>
                  <option value="name">{t("Nama")}</option>
                  <option value="class">{t("Kelas")}</option>
                  <option value="graded">{t("Skor")}</option>
                </select>
              </div>
              <button
                onClick={() => setEssayFilters({ student: "", className: "", status: "all", sort: "pending" })}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border transition-all cbt-row-hover min-h-[40px]"
                style={{ borderColor: C.base.border, color: C.base.textBody, background: C.base.surface }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t("Reset Filter")}
              </button>
            </div>
          </div>

          {essayMsg && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-sm"
              style={{
                background: essayMsg.type === "ok" ? C.ok.msgBg : C.danger.bgLight,
                color: essayMsg.type === "ok" ? C.ok.msgText : C.danger.text,
                border: `1px solid ${essayMsg.type === "ok" ? C.ok.msgBorder : C.danger.border}`,
              }}
            >
              {essayMsg.text}
            </div>
          )}

          {essays.length === 0 ? (
            <div
              className="rounded-2xl p-6 text-center text-sm"
              style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.border}`, color: C.base.textMuted }}
            >
              {t("Ujian ini tidak memiliki soal esai — semua nilai ditentukan otomatis.")}
            </div>
          ) : (
            <div
              className="rounded-xl px-4 py-3 text-sm mb-2 flex flex-wrap items-center justify-between gap-2"
              style={{ background: C.brand.bg, border: `1px solid ${C.brand.border}`, color: C.brand.dark }}
            >
              <span>
                <strong>{t("Penilaian Esai Manual")}</strong> — {t("{n} jawaban belum dinilai", { n: pendingEssays.length })}
              </span>
              <span className="tabular-nums font-semibold" style={{ color: C.brand.dark }}>
                {t("{a}/{b} {c}", { a: essays.length - pendingEssays.length, b: essays.length, c: t("sudah dinilai") })}
              </span>
            </div>
          )}

          {essays.length > 0 && pendingEssays.length === 0 && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-sm"
              style={{ background: C.ok.msgBg, color: C.ok.msgText, border: `1px solid ${C.ok.msgBorder}` }}
            >
              {t("Semua jawaban esai sudah dinilai — skor total otomatis terukur.")}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <AiProviderActiveBadge />
            </div>
            <button
              onClick={gradeAllEssayAi}
              disabled={essayAiBatchLoading || essayAiLoadingId != null || essaySavingId != null || !selectedExamId}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold hover:opacity-90 disabled:opacity-60 min-h-[42px] shrink-0"
              style={{ background: C.purple.main, color: "#FFFFFF", boxShadow: S.control }}
            >
              <Sparkles className="w-4 h-4" />
              {essayAiBatchLoading ? t("AI menilai semua…") : t("AI Grade Semua")}
            </button>
          </div>

          {displayEssays.map((e) => {
            const graded = e.score_obtained != null;
            const inputVal = essayInputs[e.answer_id]?.trim();
            const score = graded ? Number(e.score_obtained) : Number(inputVal);
            const valid = Number.isFinite(score) && score >= 0;
            return (
              <div
                key={e.answer_id}
                className="cbt-card rounded-2xl p-5"
                style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <div className="font-semibold" style={{ color: C.base.text }}>
                      {e.full_name} <span style={{ color: C.base.textFaint }}>·</span>{" "}
                      <span className="text-xs font-medium" style={{ color: C.base.textFaint }}>
                        {e.student_number || e.username}
                      </span>
                    </div>
                    <div className="text-xs" style={{ color: C.base.textFaint }}>
                      {e.submitted_at ? `${t("Dikumpulkan")} ${new Date(e.submitted_at).toLocaleString("id-ID")}` : t("Belum dikumpulkan")}
                    </div>
                  </div>
                  <span
                    className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-medium tabular-nums"
                    style={{
                      background: graded ? C.ok.bg : C.danger.bgLight,
                      color: graded ? C.ok.dark : C.danger.text,
                    }}
                  >
                    {graded && <Check className="w-3 h-3" />}
                    {graded ? `${t("Sudah dinilai")} (${e.score_obtained} / ${e.score_weight})` : t("Belum dinilai")}
                  </span>
                </div>
                <div className="mb-3">
                  <div className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textFaint }}>
                    {t("Soal (maks {n} poin)", { n: e.score_weight })}
                  </div>
                  <div className="text-sm rounded-xl px-3.5 py-2.5" style={{ background: C.base.surfaceMuted, color: C.base.textBody, border: `1px solid ${C.base.borderLight}` }}>
                    {stripTags(e.question_content) || "—"}
                  </div>
                </div>

                <div className="mb-3">
                  <div className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: C.base.textFaint }}>
                    {t("Jawaban Siswa")}
                  </div>
                  <textarea
                    readOnly
                    value={essayText(e.student_response)}
                    className="w-full px-3.5 py-2.5 rounded-xl text-sm outline-none resize-none"
                    style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, fontFamily: "inherit", boxShadow: S.inset }}
                    rows={e.score_obtained == null ? 4 : 2}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  <div className="flex items-center gap-2">
                    <label className="text-xs" style={{ color: C.base.textFaint }}>{t("Skor:")}</label>
                    <input
                      type="number"
                      min={0}
                      max={e.score_weight}
                      step="0.5"
                      value={essayInputs[e.answer_id] ?? (graded ? String(e.score_obtained) : "")}
                      onChange={(ev) => setEssayInputs((p) => ({ ...p, [e.answer_id]: ev.target.value }))}
                      className="w-20 px-2.5 py-2 rounded-xl text-base sm:text-sm text-center outline-none font-mono"
                      style={{ border: `1px solid ${C.base.border}`, background: C.base.surfaceAlt, color: C.base.text, boxShadow: S.inset }}
                      disabled={essaySavingId === e.answer_id || essayAiLoadingId === e.answer_id}
                    />
                    <span className="text-xs tabular-nums" style={{ color: C.base.textFaint }}>/ {e.score_weight}</span>
                  </div>
                  <button
                    onClick={() => gradeEssayAi(e)}
                    disabled={essaySavingId === e.answer_id || essayAiLoadingId === e.answer_id}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium hover:opacity-90 disabled:opacity-60 min-h-[40px]"
                    style={{ background: C.purple.main, color: "#FFFFFF", boxShadow: S.control }}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {essayAiLoadingId === e.answer_id ? t("AI menilai…") : t("AI Grade")}
                  </button>
                  <button
                    onClick={() => saveEssay(e)}
                    disabled={essaySavingId === e.answer_id || !valid || !Number.isFinite(score) || essayAiLoadingId === e.answer_id}
                    className="px-4 py-2 rounded-xl text-sm font-semibold hover:opacity-90 disabled:opacity-60 min-h-[40px]"
                    style={{ background: C.brand.main, color: "#FFFFFF", boxShadow: S.btnPrimary }}
                  >
                    {essaySavingId === e.answer_id ? t("Menyimpan…") : t("Simpan Nilai")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Item analysis */}
      {activeTab === "analysis" && (
        <div className="space-y-4">
          <div
            className="rounded-xl px-4 py-3 text-sm"
            style={{ background: C.brand.bg, border: `1px solid ${C.brand.border}`, color: C.brand.dark }}
          >
            <strong>{t("Analis Butir Soal")}</strong> — {t("Tingkat Kesukaran (TK): Easy ≥0.7, Medium 0.3–0.69, Hard ≤0.29 · Daya Beda (DB): Poor <0.2, Acceptable 0.2–0.29, Good 0.3–0.39, Excellent ≥0.4")}
          </div>

          <div className="cbt-card rounded-2xl overflow-hidden" style={{ border: `1px solid ${C.base.border}`, background: C.base.surface, boxShadow: S.card }}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px]">
                <thead>
                  <tr style={{ background: C.base.surfaceMuted, borderBottom: `1px solid ${C.base.border}` }}>
                    {[t("No."), t("Type"), t("Topic"), t("Correct"), t("TK (Difficulty)"), t("TK Category"), t("DB (Discrimination)"), t("DB Category"), t("Recommendation")].map((h) => (
                      <th key={h} className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide" style={{ color: C.base.textMuted }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ background: C.base.surface, borderColor: C.base.borderLight }}>
                  {itemAnalysis.map((item) => (
                    <tr key={item.no} className="cbt-row-hover transition-colors">
                      <td className="px-3 py-3 text-sm font-medium tabular-nums" style={{ color: C.base.text }}>{item.no}</td>
                      <td className="px-3 py-3 text-xs" style={{ color: C.base.textMuted }}>{t(item.type)}</td>
                      <td className="px-3 py-3 text-sm" style={{ color: C.base.text }}>{item.topic}</td>
                      <td className="px-3 py-3 text-sm tabular-nums" style={{ color: C.base.text }}>
                        {item.correct}/{item.total}
                      </td>
                      <td className="px-3 py-3 text-sm font-mono tabular-nums" style={{ color: C.base.text, fontFamily: "var(--font-mono)" }}>
                        {item.tk.toFixed(2)}
                      </td>
                      <td className="px-3 py-3">
                        <span className="text-xs px-2.5 py-0.5 rounded-full font-medium capitalize" style={{ background: tkColor[item.tkCategory].bg, color: tkColor[item.tkCategory].text }}>
                          {t(item.tkCategory)}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-sm font-mono tabular-nums" style={{ color: C.base.text, fontFamily: "var(--font-mono)" }}>
                        {item.db.toFixed(2)}
                      </td>
                      <td className="px-3 py-3">
                        <span className="text-xs px-2.5 py-0.5 rounded-full font-medium capitalize" style={{ background: dbColor[item.dbCategory].bg, color: dbColor[item.dbCategory].text }}>
                          {t(item.dbCategory)}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-xs" style={{ color: C.base.textMuted }}>
                        {item.dbCategory === "poor" ? t("Revise question") : item.tkCategory === "easy" && item.dbCategory === "acceptable" ? t("Consider harder variant") : t("Keep")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Retake & remedial approval queue */}
      {activeTab === "retakes" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs sm:text-sm" style={{ color: C.base.textMuted }}>
              {t("Tinjau pengajuan ulangi ujian / remidial dari siswa atau berikan kesempatan ulangi ujian langsung dari daftar nilai.")}
            </p>
            <select
              value={retakeFilterStatus}
              onChange={(e) => setRetakeFilterStatus(e.target.value as any)}
              className="px-3 py-2 rounded-xl text-sm outline-none"
              style={controlStyle}
            >
              <option value="all">{t("Semua Status")}</option>
              <option value="pending">{t("Menunggu Persetujuan")}</option>
              <option value="approved">{t("Disetujui (Belum Dikerjakan)")}</option>
              <option value="completed">{t("Selesai Diulang")}</option>
              <option value="rejected">{t("Ditolak")}</option>
            </select>
          </div>

          {filteredRetakeRequests.length === 0 ? (
            <div
              className="rounded-2xl p-8 text-center text-sm"
              style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, color: C.base.textMuted }}
            >
              {t("Belum ada permintaan ulangi ujian / remidial untuk ujian ini.")}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRetakeRequests.map((reqRow) => {
                const statusColor =
                  reqRow.status === "pending"
                    ? { bg: C.warn.bg, text: C.warn.dark, label: t("Menunggu") }
                    : reqRow.status === "approved"
                      ? { bg: C.brand.bg, text: C.brand.dark, label: t("Disetujui") }
                      : reqRow.status === "completed"
                        ? { bg: C.ok.bg, text: C.ok.dark, label: t("Selesai Diulang") }
                        : { bg: C.danger.bgLight, text: C.danger.text, label: t("Ditolak") };
                return (
                  <div
                    key={reqRow.id}
                    className="cbt-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm" style={{ color: C.base.text }}>
                          {reqRow.student_name ?? "—"}
                        </span>
                        <span className="text-xs tabular-nums" style={{ color: C.base.textFaint, fontFamily: "var(--font-mono)" }}>
                          {reqRow.student_number ?? reqRow.student_username ?? "—"} · {reqRow.class_name ?? "—"}
                        </span>
                        <span
                          className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                          style={{ background: statusColor.bg, color: statusColor.text }}
                        >
                          {statusColor.label}
                        </span>
                      </div>
                      <div className="text-xs tabular-nums" style={{ color: C.base.textMuted }}>
                        {reqRow.request_type === "technical_issue"
                          ? t("Kendala Teknis / Submit Otomatis")
                          : reqRow.request_type === "retake"
                            ? t("Ujian Ulang")
                            : t("Remidial")}
                        {" · "}
                        {t("Percobaan ke-{n}", { n: Number(reqRow.attempt_number || 1) })}
                        {reqRow.previous_score != null ? ` · ${t("Nilai sebelumnya")}: ${Math.round(Number(reqRow.previous_score))}/100` : ""}
                        {reqRow.current_score != null && reqRow.status === "completed"
                          ? ` · ${t("Nilai terbaru")}: ${Math.round(Number(reqRow.current_score))}/100`
                          : ""}
                      </div>
                      <div className="text-xs" style={{ color: C.base.textBody }}>
                        “{reqRow.reason}”
                      </div>
                      {reqRow.review_note && (
                        <div className="text-xs" style={{ color: C.base.textFaint }}>
                          {t("Catatan peninjau")}: {reqRow.review_note}
                        </div>
                      )}
                    </div>
                    {reqRow.status === "pending" && (
                      <div className="flex items-center gap-2 shrink-0">
                        <Btn size="sm" variant="primary" onClick={() => openRetakeReview(reqRow, "approve")}>
                          <Check className="w-3.5 h-3.5" />
                          {t("Setujui")}
                        </Btn>
                        <Btn size="sm" variant="danger" onClick={() => openRetakeReview(reqRow, "reject")}>
                          <X className="w-3.5 h-3.5" />
                          {t("Tolak")}
                        </Btn>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {printPreviewOpen && (
        <Modal
          title={t("Pratinjau Laporan Hasil Ujian (PDF)")}
          onClose={() => setPrintPreviewOpen(false)}
          width={920}
          actions={
            <>
              <Btn onClick={() => setPrintPreviewOpen(false)} style={{ flex: 1 }}>
                {t("Tutup")}
              </Btn>
              <Btn variant="primary" onClick={() => window.print()} style={{ flex: 1 }}>
                <Printer className="w-4 h-4" />
                {t("Cetak / Simpan PDF")}
              </Btn>
            </>
          }
        >
          <div id="smartcbt-print-report" className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b" style={{ borderColor: C.base.border }}>
              <div>
                <h2 className="text-lg font-bold" style={{ color: C.base.text, fontFamily: "var(--font-serif)" }}>
                  {selectedExamTitle}
                </h2>
                <p className="text-xs mt-0.5" style={{ color: C.base.textMuted }}>
                  {t("Grading report")} · {new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}
                </p>
              </div>
              <span className="text-xs font-medium tabular-nums" style={{ color: C.base.textMuted }}>
                {sorted.length} {t("siswa")}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: t("Average"), val: String(avgScore) },
                { label: t("Highest"), val: String(highest) },
                { label: t("Lowest"), val: String(lowest) },
                { label: t("Pass rate"), val: `${results.length ? Math.round((passing / results.length) * 100) : 0}%` },
              ].map((st) => (
                <div
                  key={st.label}
                  className="rounded-xl px-3 py-2.5 text-center"
                  style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.border}` }}
                >
                  <div className="text-lg font-bold tabular-nums" style={{ color: C.base.text }}>{st.val}</div>
                  <div className="text-[11px]" style={{ color: C.base.textMuted }}>{st.label}</div>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto rounded-xl border" style={{ borderColor: C.base.border }}>
              <table className="w-full text-xs">
                <thead>
                  <tr style={{ background: C.base.surfaceMuted, borderBottom: `1px solid ${C.base.border}` }}>
                    <th className="px-3 py-2 text-left font-semibold">#</th>
                    <th className="px-3 py-2 text-left font-semibold">{t("Student")}</th>
                    <th className="px-3 py-2 text-left font-semibold">{t("Student Number")}</th>
                    <th className="px-3 py-2 text-left font-semibold">{t("Class")}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t("Score")}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t("Correct")}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t("Wrong")}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t("Essay")}</th>
                    <th className="px-3 py-2 text-left font-semibold">{t("Status")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: C.base.borderLight }}>
                  {sorted.map((row, idx) => (
                    <tr key={row.id}>
                      <td className="px-3 py-2 tabular-nums">{idx + 1}</td>
                      <td className="px-3 py-2 font-medium">{row.name}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">{row.nis}</td>
                      <td className="px-3 py-2">{row.className}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{row.score}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.correct}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.wrong}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.essayScore}/{row.essayMax}</td>
                      <td className="px-3 py-2">{row.status === "complete" ? t("Graded") : row.status === "needs_manual" ? t("Manual Needed") : t("Auto Graded")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      )}

      {retakeReview && (
        <Modal
          title={
            retakeReview.mode === "approve"
              ? t("Setujui Ulangi Ujian / Remidial")
              : t("Tolak Permohonan Ulangi Ujian")
          }
          onClose={() => !retakeBusy && setRetakeReview(null)}
          dismissable={!retakeBusy}
          actions={
            <>
              <Btn onClick={() => setRetakeReview(null)} disabled={retakeBusy} style={{ flex: 1 }}>
                {t("Batal")}
              </Btn>
              <Btn
                variant={retakeReview.mode === "approve" ? "primary" : "danger"}
                onClick={handleConfirmRetakeReview}
                disabled={retakeBusy}
                style={{ flex: 1 }}
              >
                {retakeBusy
                  ? t("Memproses…")
                  : retakeReview.mode === "approve"
                    ? t("Setujui & Buka Sesi")
                    : t("Tolak Permohonan")}
              </Btn>
            </>
          }
        >
          <div className="space-y-3">
            <div className="text-xs leading-relaxed" style={{ color: C.base.textMuted }}>
              <strong style={{ color: C.base.text }}>{retakeReview.request.student_name}</strong>
              {retakeReview.request.previous_score != null
                ? ` · ${t("Nilai sebelumnya")}: ${Math.round(Number(retakeReview.request.previous_score))}/100`
                : ""}
            </div>
            <div
              className="rounded-xl px-3 py-2 text-xs"
              style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.border}`, color: C.base.textBody }}
            >
              {retakeReview.request.reason}
            </div>
            {retakeReview.mode === "approve" && (
              <div>
                <label className="block text-xs font-medium mb-1.5" style={{ color: C.base.textBody }}>
                  {t("Tambahan Waktu (Opsional)")}
                </label>
                <select
                  value={retakeExtraMinutes}
                  onChange={(e) => setRetakeExtraMinutes(e.target.value)}
                  disabled={retakeBusy}
                  className="w-full px-3 py-2 rounded-xl text-sm outline-none"
                  style={controlStyle}
                >
                  <option value="0">{t("Sesuai durasi ujian standar")}</option>
                  <option value="5">+5 {t("menit")}</option>
                  <option value="10">+10 {t("menit")}</option>
                  <option value="15">+15 {t("menit")}</option>
                  <option value="30">+30 {t("menit")}</option>
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: C.base.textBody }}>
                {t("Catatan Guru / Admin (Opsional)")}
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={retakeReviewNote}
                onChange={(e) => setRetakeReviewNote(e.target.value)}
                disabled={retakeBusy}
                placeholder={t("Catatan untuk siswa…")}
                className="w-full px-3 py-2 rounded-xl text-sm outline-none resize-none"
                style={controlStyle}
              />
            </div>
          </div>
        </Modal>
      )}

      {grantRow && (
        <Modal
          title={t("Berikan Ulangi Ujian / Remidial")}
          onClose={() => !retakeBusy && setGrantRow(null)}
          dismissable={!retakeBusy}
          actions={
            <>
              <Btn onClick={() => setGrantRow(null)} disabled={retakeBusy} style={{ flex: 1 }}>
                {t("Batal")}
              </Btn>
              <Btn variant="primary" onClick={handleConfirmGrantRetake} disabled={retakeBusy} style={{ flex: 1 }}>
                <RotateCcw className="w-3.5 h-3.5" />
                {retakeBusy ? t("Memproses…") : t("Buka Ulangi Ujian")}
              </Btn>
            </>
          }
        >
          <div className="space-y-3">
            <div className="text-xs leading-relaxed" style={{ color: C.base.textMuted }}>
              <strong style={{ color: C.base.text }}>{grantRow.name}</strong>
              {` · ${t("Nilai")}: ${grantRow.score}/100 (KKM ${grantRow.passingScore})`}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: C.base.textBody }}>
                {t("Kategori")}
              </label>
              <select
                value={grantType}
                onChange={(e) => setGrantType(e.target.value as RetakeRequestType)}
                disabled={retakeBusy}
                className="w-full px-3 py-2 rounded-xl text-sm outline-none"
                style={controlStyle}
              >
                <option value="remedial">{t("Remidial")}</option>
                <option value="technical_issue">{t("Kendala Teknis / Submit Otomatis")}</option>
                <option value="retake">{t("Ujian Ulang")}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: C.base.textBody }}>
                {t("Tambahan Waktu (Opsional)")}
              </label>
              <select
                value={grantExtraMinutes}
                onChange={(e) => setGrantExtraMinutes(e.target.value)}
                disabled={retakeBusy}
                className="w-full px-3 py-2 rounded-xl text-sm outline-none"
                style={controlStyle}
              >
                <option value="0">{t("Sesuai durasi ujian standar")}</option>
                <option value="5">+5 {t("menit")}</option>
                <option value="10">+10 {t("menit")}</option>
                <option value="15">+15 {t("menit")}</option>
                <option value="30">+30 {t("menit")}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: C.base.textBody }}>
                {t("Alasan / Catatan")}
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={grantReason}
                onChange={(e) => setGrantReason(e.target.value)}
                disabled={retakeBusy}
                className="w-full px-3 py-2 rounded-xl text-sm outline-none resize-none"
                style={controlStyle}
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
