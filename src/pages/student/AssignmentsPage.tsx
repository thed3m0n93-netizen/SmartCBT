/**
 * SmartCBT — Student assignments (tugas) page.
 *
 * Students browse class assignments in Grid, Dock, or 3D Cover Flow view,
 * inspect instructions/attachments, write answers and stage file uploads
 * (`uploadAssignmentSubmission`), and submit or review teacher grades/feedback.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  FileText,
  Inbox,
  Paperclip,
  RefreshCw,
  X,
} from "lucide-react";
import { useAuth } from "../../app/AuthContext";
import { useI18n } from "../../i18n";
import { C, S, alpha } from "../../styles/tokens";
import { Btn, Card, Modal, Notice } from "../../components/ui";
import { useDataTable, matchesSearch, type Accessors } from "../../hooks/useDataTable";
import { ResultCount, TablePagination } from "../../components/DataTable";
import {
  CollectionCoverFlowStage,
  CollectionDockStage,
  ViewModeSwitcher,
  useViewMode,
} from "../../components/CollectionViews";
import { subjectAccent } from "../../components/BankCard";
import {
  fetchAssignments,
  fetchSubjects,
  submitAssignment,
  uploadAssignmentSubmission,
  type AssignmentRow,
  type SubjectRow,
} from "../../lib/api";

/** One locally staged attachment (uploaded as soon as it is picked). */
interface StagedFile {
  url: string;
  name: string;
  sizeBytes: number;
  mimeType: string | null;
}

/** Uploaded-file count / size guards shared with the server. */
const MAX_FILES = 5;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (isNaN(date.getTime())) return "—";
  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Human-readable remaining time until the deadline. */
function dueLabel(
  dueAt?: string | null,
  now = Date.now(),
): { text: string; overdue: boolean; soon: boolean } {
  if (!dueAt) return { text: "", overdue: false, soon: false };
  const ms = new Date(dueAt).getTime() - now;
  if (!Number.isFinite(ms)) return { text: "", overdue: false, soon: false };
  if (ms <= 0) return { text: "", overdue: true, soon: false };
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const text =
    days > 0 ? `${days}h ${hours}j` : hours > 0 ? `${hours}j ${minutes}m` : `${minutes}m`;
  return { text, overdue: false, soon: ms < 86_400_000 };
}

/** Status chip shown on each assignment card. */
function statusOf(row: AssignmentRow, now: number) {
  if (row.submission_status === "graded") {
    return { key: "graded", label: "Sudah Dinilai", bg: C.ok.bg, color: C.ok.dark };
  }
  if (row.submission_status === "returned") {
    return { key: "returned", label: "Dikembalikan", bg: C.warn.bg, color: C.warn.dark };
  }
  if (row.submission_status === "submitted") {
    return { key: "submitted", label: "Terkumpul", bg: C.brand.bg, color: C.brand.main };
  }
  const overdue = !!row.due_at && new Date(row.due_at).getTime() < now;
  if (overdue) {
    return { key: "late", label: "Terlambat", bg: C.danger.bg, color: C.danger.main };
  }
  return {
    key: "pending",
    label: "Belum Dikumpulkan",
    bg: C.base.surfaceSoft,
    color: C.base.textMuted,
  };
}

type StudentAssignmentSortKey = "recent" | "due" | "title" | "score";

const ASSIGNMENT_ACCESSORS: Accessors<AssignmentRow, StudentAssignmentSortKey> = {
  recent: (a) => a.created_at || "",
  due: (a) => a.due_at || "9999-12-31",
  title: (a) => a.title || "",
  score: (a) => (a.score != null ? Number(a.score) : -1),
};

export default function StudentAssignmentsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const studentId = user?.id ?? "";

  const [rows, setRows] = useState<AssignmentRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [filter, setFilter] = useState<"all" | "pending" | "submitted" | "graded">("all");
  const [search, setSearch] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [viewMode, setViewMode] = useViewMode("smartcbt:view:student-assignments", "grid");
  const [activeAssignmentId, setActiveAssignmentId] = useState<string | null>(null);

  // Per-assignment draft (text + files staged for this hand-in).
  const [drafts, setDrafts] = useState<
    Record<string, { text: string; files: StagedFile[] }>
  >({});
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, subjectRows] = await Promise.all([
        fetchAssignments(),
        fetchSubjects().catch(() => [] as SubjectRow[]),
      ]);
      setRows(data);
      setSubjects(subjectRows);
    } catch (err: any) {
      setError(err?.message || t("Gagal memuat daftar tugas."));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const ensureDraftSeeded = useCallback((row: AssignmentRow) => {
    setDrafts((d) =>
      d[row.id]
        ? d
        : {
            ...d,
            [row.id]: { text: row.submission_text ?? "", files: [] },
          },
    );
  }, []);

  const openModalFor = (row: AssignmentRow) => {
    ensureDraftSeeded(row);
    setActiveAssignmentId(row.id);
  };

  const setDraft = (
    id: string,
    patch: Partial<{ text: string; files: StagedFile[] }>,
  ) => {
    setDrafts((d) => ({
      ...d,
      [id]: {
        text: patch.text ?? d[id]?.text ?? "",
        files: patch.files ?? d[id]?.files ?? [],
      },
    }));
  };

  const handleFilesPicked = async (assignmentId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    setFormErrors((e) => ({ ...e, [assignmentId]: "" }));
    const current = drafts[assignmentId]?.files ?? [];
    const room = MAX_FILES - current.length;
    if (room <= 0) {
      setFormErrors((e) => ({
        ...e,
        [assignmentId]: t("Maksimal {n} berkas per pengumpulan.", { n: MAX_FILES }),
      }));
      return;
    }

    const picked = Array.from(files).slice(0, room);
    setUploadingId(assignmentId);
    const staged: StagedFile[] = [];
    for (const file of picked) {
      if (file.size > MAX_FILE_BYTES) {
        setFormErrors((e) => ({
          ...e,
          [assignmentId]: t("Ukuran file {name} melebihi batas 50 MB.", {
            name: file.name,
          }),
        }));
        continue;
      }
      try {
        const uploaded = await uploadAssignmentSubmission(
          file,
          assignmentId,
          studentId || undefined,
        );
        if (!uploaded?.path) {
          throw new Error(t("Server tidak mengembalikan URL berkas."));
        }
        staged.push({
          url: uploaded.path,
          name: uploaded.file_name || file.name,
          sizeBytes: Number(uploaded.size_bytes) || file.size,
          mimeType: uploaded.mime_type || file.type || null,
        });
      } catch (err: any) {
        setFormErrors((e) => ({
          ...e,
          [assignmentId]: err?.message || t("Gagal mengunggah berkas."),
        }));
      }
    }
    if (staged.length > 0) {
      setDraft(assignmentId, { files: [...current, ...staged] });
    }
    setUploadingId(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeStagedFile = (assignmentId: string, url: string) => {
    const current = drafts[assignmentId]?.files ?? [];
    setDraft(assignmentId, { files: current.filter((f) => f.url !== url) });
  };

  const handleSubmit = async (row: AssignmentRow) => {
    const draft = drafts[row.id] ?? { text: row.submission_text ?? "", files: [] };
    const text = draft.text.trim();
    if (!text && draft.files.length === 0) {
      setFormErrors((e) => ({
        ...e,
        [row.id]: t("Tulis jawaban atau lampirkan minimal satu berkas."),
      }));
      return;
    }
    setSubmittingId(row.id);
    setFormErrors((e) => ({ ...e, [row.id]: "" }));
    setNotice(null);
    try {
      const res = await submitAssignment(row.id, {
        text,
        files: draft.files.map((f) => ({
          url: f.url,
          name: f.name,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
        })),
      });
      setNotice(
        res.isLate
          ? t("Tugas dikumpulkan (terlambat) — guru akan menilai jawaban Anda.")
          : t("Tugas berhasil dikumpulkan."),
      );
      setDrafts((d) => ({ ...d, [row.id]: { text: "", files: [] } }));
      setActiveAssignmentId(null);
      await load();
    } catch (err: any) {
      setFormErrors((e) => ({
        ...e,
        [row.id]: err?.message || t("Gagal mengumpulkan tugas."),
      }));
    } finally {
      setSubmittingId(null);
    }
  };

  const now = Date.now();
  const statusKey = (row: AssignmentRow) => statusOf(row, now).key;
  const counts = {
    all: rows.length,
    pending: rows.filter((r) => ["pending", "late"].includes(statusKey(r))).length,
    submitted: rows.filter((r) => ["submitted", "returned"].includes(statusKey(r))).length,
    graded: rows.filter((r) => statusKey(r) === "graded").length,
  };

  const subjectOptions = useMemo(() => {
    if (subjects.length > 0) return subjects;
    const map = new Map<number, SubjectRow>();
    for (const a of rows) {
      if (a.subject_id != null && a.subject_name) {
        map.set(Number(a.subject_id), {
          id: Number(a.subject_id),
          subject_code: "",
          subject_name: a.subject_name,
        });
      }
    }
    return Array.from(map.values());
  }, [subjects, rows]);

  const visible = useMemo(() => {
    return rows.filter((row) => {
      const key = statusKey(row);
      if (filter === "pending" && key !== "pending" && key !== "late") return false;
      if (filter === "submitted" && key !== "submitted" && key !== "returned") return false;
      if (filter === "graded" && key !== "graded") return false;
      if (subjectFilter !== "all" && String(row.subject_id ?? "") !== subjectFilter) return false;
      return matchesSearch(row, search, [
        (a) => a.title,
        (a) => a.description,
        (a) => a.subject_name,
        (a) => a.teacher_name,
      ]);
    });
  }, [rows, filter, subjectFilter, search]);

  const table = useDataTable<AssignmentRow, StudentAssignmentSortKey>(visible, {
    pageSize: 12,
    pageSizeOptions: [12, 24, 48],
    initialSort: { key: "recent", dir: "desc" },
    accessors: ASSIGNMENT_ACCESSORS,
  });

  const activeModalRow = useMemo(
    () => rows.find((r) => r.id === activeAssignmentId) ?? null,
    [rows, activeAssignmentId],
  );

  const renderSummaryCard = (row: AssignmentRow, compactMode = false) => {
    const status = statusOf(row, now);
    const due = dueLabel(row.due_at, now);
    const maxScore = Number(row.max_score) || 100;
    const scored = row.score != null ? Number(row.score) : null;
    const accent = subjectAccent(row.subject_name || "Umum");
    const ctaLabel =
      row.submission_status === "graded"
        ? t("Lihat Nilai & Detail")
        : row.submission_id
          ? t("Edit Jawaban")
          : t("Kerjakan Tugas");

    return (
      <article
        key={row.id}
        className={`cbt-card ${compactMode ? "" : "cbt-card-hover"} rounded-2xl p-5 flex flex-col gap-3.5 transition-all`}
        style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap mb-1.5 text-xs">
              <span
                className="px-2 py-0.5 rounded-md font-semibold"
                style={{ background: status.bg, color: status.color }}
              >
                {status.label}
              </span>
              {row.subject_name && (
                <span className="font-semibold truncate" style={{ color: accent }}>
                  {row.subject_name}
                </span>
              )}
              {row.allow_file_upload && (
                <span className="inline-flex items-center gap-1" style={{ color: C.purple.dark }}>
                  <Paperclip className="w-3 h-3" />
                  {t("Berkas")}
                </span>
              )}
            </div>
            <h3 className="font-semibold text-base line-clamp-2" style={{ color: C.base.text }}>
              {row.title}
            </h3>
          </div>

          {scored != null && (
            <div className="text-right tabular-nums shrink-0">
              <div
                className="text-2xl font-bold leading-none"
                style={{ color: C.ok.main, fontFamily: "var(--font-serif)" }}
              >
                {scored}
              </div>
              <div className="text-[10px]" style={{ color: C.base.textFaint }}>
                / {maxScore}
              </div>
            </div>
          )}
        </div>

        {row.description ? (
          <p className="text-xs sm:text-sm line-clamp-2 leading-relaxed" style={{ color: C.base.textMuted }}>
            {row.description}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <div
            className="rounded-xl px-3 py-2"
            style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.borderLight}` }}
          >
            <div className="text-[11px] mb-0.5" style={{ color: C.base.textFaint }}>
              {t("Tenggat")}
            </div>
            <div className="text-xs font-semibold truncate tabular-nums" style={{ color: C.base.text }}>
              {row.due_at ? formatDateTime(row.due_at) : t("Tidak dibatasi")}
            </div>
          </div>
          <div
            className="rounded-xl px-3 py-2"
            style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.borderLight}` }}
          >
            <div className="text-[11px] mb-0.5" style={{ color: C.base.textFaint }}>
              {due.text && !due.overdue ? t("Sisa Waktu") : t("Nilai Maks")}
            </div>
            <div
              className="text-xs font-semibold truncate tabular-nums"
              style={{ color: due.soon ? C.warn.dark : C.base.text }}
            >
              {due.text && !due.overdue ? due.text : `${maxScore} poin`}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs" style={{ color: C.base.textFaint }}>
          <span className="truncate">{row.teacher_name ? `${t("Guru")}: ${row.teacher_name}` : t("Tugas Kelas")}</span>
          {row.attachment_name && (
            <span className="inline-flex items-center gap-1 shrink-0" style={{ color: C.brand.dark }}>
              <FileText className="w-3.5 h-3.5" />
              {t("Lampiran")}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => openModalFor(row)}
          className="mt-auto w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold transition-all hover:opacity-90 active:scale-[0.99] min-h-[42px]"
          style={{
            background: row.submission_status === "graded" ? C.base.surfaceSoft : C.brand.main,
            color: row.submission_status === "graded" ? C.base.text : "#FFFFFF",
            border: row.submission_status === "graded" ? `1px solid ${C.base.border}` : "none",
            boxShadow: row.submission_status === "graded" ? S.control : S.btnPrimary,
          }}
        >
          {ctaLabel}
        </button>
      </article>
    );
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div
            className="text-xs font-semibold uppercase tracking-widest"
            style={{ color: C.base.textFaint }}
          >
            {t("Assignments")}
          </div>
          <h1
            className="text-2xl font-bold mt-1"
            style={{ color: C.base.text, fontFamily: "var(--font-serif)" }}
          >
            {t("Tugas Saya")}
          </h1>
          <p className="text-sm mt-1" style={{ color: C.base.textMuted }}>
            {t("Kerjakan tugas, tulis jawaban, lalu unggah berkas dalam tampilan Grid, Dock, atau Cover Flow.")}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium min-h-[40px] cbt-row-hover"
          style={{
            border: `1px solid ${C.base.border}`,
            color: C.base.textBody,
            background: C.base.surface,
            boxShadow: S.control,
          }}
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {t("Refresh")}
        </button>
      </header>

      {notice && <Notice type="ok">{notice}</Notice>}
      {error && <Notice type="error">{error}</Notice>}

      {/* Balanced 2-row filter toolbar & view switcher */}
      <div
        className="cbt-card rounded-2xl p-3.5 space-y-2.5"
        style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              table.reset();
            }}
            placeholder={t("Cari judul, deskripsi, mapel, atau guru...")}
            aria-label={t("Cari tugas")}
            className="min-w-[200px] flex-1 rounded-xl px-3.5 py-2 text-base sm:text-sm outline-none"
            style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.border}`, color: C.base.text, boxShadow: S.inset }}
          />
          <div className="flex items-center gap-2.5 flex-wrap">
            <ResultCount count={visible.length} label={`${visible.length} tugas`} />
            <ViewModeSwitcher value={viewMode} onChange={setViewMode} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "all", label: t("Semua") },
                { key: "pending", label: t("Belum Dikumpulkan") },
                { key: "submitted", label: t("Terkumpul") },
                { key: "graded", label: t("Sudah Dinilai") },
              ] as const
            ).map((tab) => {
              const active = filter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setFilter(tab.key);
                    table.reset();
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium transition-all min-h-[36px] inline-flex items-center whitespace-nowrap"
                  style={{
                    background: active ? C.base.dark : C.base.surfaceAlt,
                    color: active ? "#FFFFFF" : C.base.textMuted,
                    border: `1px solid ${active ? C.base.dark : C.base.border}`,
                    boxShadow: active ? S.control : undefined,
                  }}
                >
                  {tab.label}
                  <span
                    className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] tabular-nums"
                    style={{
                      background: active ? "rgba(255,255,255,0.2)" : C.base.surfaceSoft,
                      color: active ? "#FFFFFF" : C.base.textMuted,
                    }}
                  >
                    {counts[tab.key]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <select
              value={subjectFilter}
              onChange={(e) => {
                setSubjectFilter(e.target.value);
                table.reset();
              }}
              aria-label={t("Filter mata pelajaran")}
              className="min-w-[140px] rounded-xl px-3 py-1.5 text-sm outline-none min-h-[36px]"
              style={{ background: C.base.surfaceAlt, border: `1px solid ${C.base.border}`, color: C.base.text, boxShadow: S.inset }}
            >
              <option value="all">{t("Semua mapel")}</option>
              {subjectOptions.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.subject_name}
                </option>
              ))}
            </select>
            <select
              value={table.sort ? `${table.sort.key}:${table.sort.dir}` : "recent:desc"}
              onChange={(e) => {
                const [key, dir] = e.target.value.split(":");
                if (!key) return;
                table.setSort({ key: key as StudentAssignmentSortKey, dir: dir as "asc" | "desc" });
              }}
              aria-label={t("Urutkan tugas")}
              className="min-w-[150px] rounded-xl px-3 py-1.5 text-sm outline-none min-h-[36px]"
              style={{ background: C.base.surfaceAlt, border: `1px solid ${C.base.border}`, color: C.base.text, boxShadow: S.inset }}
            >
              <option value="recent:desc">{t("Terbaru")}</option>
              <option value="due:asc">{t("Tenggat terdekat")}</option>
              <option value="title:asc">{t("Judul A-Z")}</option>
              <option value="score:desc">{t("Nilai tertinggi")}</option>
            </select>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-52 rounded-2xl animate-pulse" style={{ background: C.base.surfaceSoft }} />
          ))}
        </div>
      ) : table.rows.length === 0 ? (
        <Card>
          <div className="py-10 text-center flex flex-col items-center">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center mb-3"
              style={{ background: C.base.surfaceSoft, color: C.base.textMuted }}
            >
              <Inbox className="w-6 h-6" />
            </div>
            <p className="text-sm font-medium" style={{ color: C.base.text }}>
              {rows.length === 0 ? t("Belum ada tugas untuk kelasmu.") : t("Tidak ada tugas yang cocok dengan filter.")}
            </p>
            <p className="text-xs mt-1" style={{ color: C.base.textFaint }}>
              {t("Tugas yang diberikan guru akan muncul di halaman ini.")}
            </p>
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          {viewMode === "dock" && (
            <CollectionDockStage
              items={table.rows}
              getKey={(r) => r.id}
              dockTitle={t("Dock Tugas Saya")}
              getTileLabel={(r) => r.title}
              renderStage={(row) => (
                <StudentAssignmentDetailCard
                  row={row}
                  now={now}
                  draft={drafts[row.id] ?? { text: row.submission_text ?? "", files: [] }}
                  uploading={uploadingId === row.id}
                  submitting={submittingId === row.id}
                  formError={formErrors[row.id] ?? ""}
                  fileInputRef={fileInputRef}
                  onTextChange={(text) => setDraft(row.id, { text })}
                  onPickFiles={(files) => void handleFilesPicked(row.id, files)}
                  onRemoveFile={(url) => removeStagedFile(row.id, url)}
                  onSubmit={() => void handleSubmit(row)}
                  t={t}
                />
              )}
              renderDockTile={(row) => {
                const status = statusOf(row, now);
                const accent = subjectAccent(row.subject_name || "Umum");
                return (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded font-semibold truncate"
                        style={{ background: status.bg, color: status.color }}
                      >
                        {status.label}
                      </span>
                      {row.score != null && (
                        <span className="text-[11px] font-bold tabular-nums" style={{ color: C.ok.main }}>
                          {Number(row.score)}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-semibold line-clamp-2 leading-snug" style={{ color: C.base.text }}>
                      {row.title}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: accent }}>
                      {row.subject_name || t("Umum")}
                    </div>
                  </div>
                );
              }}
            />
          )}

          {viewMode === "coverflow" && (
            <CollectionCoverFlowStage
              items={table.rows}
              getKey={(r) => r.id}
              getTitle={(r) => r.title}
              getSubtitle={(r) => {
                const st = statusOf(r, now).label;
                return `${r.subject_name || t("Umum")} · ${st}${r.due_at ? ` · ${formatDateTime(r.due_at)}` : ""}`;
              }}
              cardWidth={420}
              stageHeight={390}
              renderCard={(row, { isCenter }) => (
                <div
                  style={{
                    borderRadius: 16,
                    boxShadow: isCenter ? S.elevated : S.card,
                    border: isCenter ? `1px solid ${alpha(C.brand.main, 45)}` : undefined,
                  }}
                >
                  {renderSummaryCard(row, true)}
                </div>
              )}
            />
          )}

          {viewMode === "grid" && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {table.rows.map((row) => renderSummaryCard(row))}
            </div>
          )}

          <div
            className="cbt-card rounded-2xl overflow-hidden"
            style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
          >
            <TablePagination {...table.paginationProps} style={{ borderTop: "none" }} />
          </div>
        </div>
      )}

      {/* Focused Detail & Submission Modal (used by Grid and Cover Flow cards) */}
      {activeModalRow && (
        <Modal
          title={activeModalRow.title}
          width={680}
          onClose={() => setActiveAssignmentId(null)}
        >
          <StudentAssignmentDetailBody
            row={activeModalRow}
            now={now}
            draft={drafts[activeModalRow.id] ?? { text: activeModalRow.submission_text ?? "", files: [] }}
            uploading={uploadingId === activeModalRow.id}
            submitting={submittingId === activeModalRow.id}
            formError={formErrors[activeModalRow.id] ?? ""}
            fileInputRef={fileInputRef}
            onTextChange={(text) => setDraft(activeModalRow.id, { text })}
            onPickFiles={(files) => void handleFilesPicked(activeModalRow.id, files)}
            onRemoveFile={(url) => removeStagedFile(activeModalRow.id, url)}
            onSubmit={() => void handleSubmit(activeModalRow)}
            onClose={() => setActiveAssignmentId(null)}
            t={t}
          />
        </Modal>
      )}
    </div>
  );
}

/* ── Detailed submission card (for Dock spotlight & Modal) ───────────────── */

interface DetailProps {
  row: AssignmentRow;
  now: number;
  draft: { text: string; files: StagedFile[] };
  uploading: boolean;
  submitting: boolean;
  formError: string;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onTextChange: (text: string) => void;
  onPickFiles: (files: FileList | null) => void;
  onRemoveFile: (url: string) => void;
  onSubmit: () => void;
  onClose?: () => void;
  t: (key: string, vars?: Record<string, any>) => string;
}

function StudentAssignmentDetailCard(props: DetailProps) {
  const { row, now, t } = props;
  const status = statusOf(row, now);
  const due = dueLabel(row.due_at, now);
  const maxScore = Number(row.max_score) || 100;
  const scored = row.score != null ? Number(row.score) : null;

  return (
    <Card pad={false} style={{ overflow: "hidden" }}>
      <div className="px-4 sm:px-5 py-4 border-b" style={{ borderColor: C.base.borderLight }}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap mb-1 text-xs">
              <span
                className="px-2 py-0.5 rounded-md font-semibold"
                style={{ background: status.bg, color: status.color }}
              >
                {status.label}
              </span>
              {row.subject_name && (
                <span className="font-semibold" style={{ color: C.brand.dark }}>
                  {row.subject_name}
                </span>
              )}
              {row.allow_file_upload && (
                <span className="inline-flex items-center gap-1" style={{ color: C.purple.dark }}>
                  <Paperclip className="w-3 h-3" />
                  {t("Unggah berkas")}
                </span>
              )}
            </div>
            <h3 className="font-semibold text-base sm:text-lg" style={{ color: C.base.text }}>
              {row.title}
            </h3>
            <div className="text-xs mt-1" style={{ color: C.base.textMuted }}>
              {row.teacher_name ? `${t("Guru")}: ${row.teacher_name}` : ""}
              {row.due_at ? ` · ${t("Tenggat")}: ${formatDateTime(row.due_at)}` : ""}
              {` · ${t("Nilai maks")}: ${maxScore}`}
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {due.text && !due.overdue && (
              <span
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg font-medium tabular-nums"
                style={{
                  background: due.soon ? C.warn.bg : C.base.surfaceSoft,
                  color: due.soon ? C.warn.dark : C.base.textMuted,
                }}
              >
                <Clock className="w-3 h-3" />
                {due.text}
              </span>
            )}
            {scored != null && (
              <div className="text-right tabular-nums">
                <div
                  className="text-2xl font-bold leading-none"
                  style={{ color: C.ok.main, fontFamily: "var(--font-serif)" }}
                >
                  {scored}
                </div>
                <div className="text-[10px]" style={{ color: C.base.textFaint }}>
                  / {maxScore}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-5">
        <StudentAssignmentDetailBody {...props} />
      </div>
    </Card>
  );
}

function StudentAssignmentDetailBody({
  row,
  now,
  draft,
  uploading,
  submitting,
  formError,
  fileInputRef,
  onTextChange,
  onPickFiles,
  onRemoveFile,
  onSubmit,
  onClose,
  t,
}: DetailProps) {
  const status = statusOf(row, now);
  const due = dueLabel(row.due_at, now);
  const locked = row.submission_status === "graded";
  const existingFiles = row.files ?? [];
  const maxScore = Number(row.max_score) || 100;
  const scored = row.score != null ? Number(row.score) : null;
  const lateBlocked = due.overdue && !row.allow_late_submission;
  const busy = submitting || uploading;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="px-2 py-0.5 rounded-md font-semibold"
            style={{ background: status.bg, color: status.color }}
          >
            {status.label}
          </span>
          {row.subject_name && (
            <span className="font-semibold" style={{ color: C.brand.dark }}>
              {row.subject_name}
            </span>
          )}
          {row.due_at && (
            <span style={{ color: C.base.textMuted }}>
              · {t("Tenggat")}: {formatDateTime(row.due_at)}
            </span>
          )}
        </div>
        {scored != null && (
          <span className="font-bold tabular-nums" style={{ color: C.ok.dark }}>
            {t("Nilai")}: {scored}/{maxScore}
          </span>
        )}
      </div>

      {row.description && (
        <div>
          <div
            className="text-xs font-semibold uppercase tracking-wide mb-1"
            style={{ color: C.base.textFaint }}
          >
            {t("Deskripsi")}
          </div>
          <div className="text-sm whitespace-pre-wrap" style={{ color: C.base.textBody }}>
            {row.description}
          </div>
        </div>
      )}

      {row.instructions && (
        <div>
          <div
            className="text-xs font-semibold uppercase tracking-wide mb-1"
            style={{ color: C.base.textFaint }}
          >
            {t("Petunjuk Pengerjaan")}
          </div>
          <div
            className="text-sm whitespace-pre-wrap rounded-xl px-3.5 py-2.5"
            style={{ background: C.base.surfaceMuted, color: C.base.textBody, boxShadow: S.inset }}
          >
            {row.instructions}
          </div>
        </div>
      )}

      {row.attachment_url && (
        <a
          href={row.attachment_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium min-h-[44px]"
          style={{
            background: C.brand.bg,
            color: C.brand.dark,
            border: `1px solid ${C.brand.border}`,
          }}
        >
          <FileText className="w-4 h-4 shrink-0" />
          {t("Buka lampiran dari guru")}
          {row.attachment_name ? `: ${row.attachment_name}` : ""}
        </a>
      )}

      {row.submission_id && (
        <div
          className="rounded-xl px-3.5 py-3 space-y-2"
          style={{ background: C.ok.bgLight, border: `1px solid ${C.ok.border}` }}
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-medium" style={{ color: C.ok.dark }}>
              <Check className="w-4 h-4" />
              {t("Dikumpulkan")} {formatDateTime(row.submitted_at)}
            </span>
            {row.graded_at && (
              <span className="text-xs" style={{ color: C.ok.dark }}>
                {t("Dinilai")} {formatDateTime(row.graded_at)}
              </span>
            )}
          </div>
          {row.submission_text && (
            <div className="text-sm whitespace-pre-wrap" style={{ color: C.base.textBody }}>
              {row.submission_text}
            </div>
          )}
          {existingFiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {existingFiles.map((file) => (
                <a
                  key={file.id}
                  href={file.file_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg min-h-[38px]"
                  style={{
                    background: C.base.surface,
                    border: `1px solid ${C.base.border}`,
                    color: C.brand.dark,
                  }}
                >
                  <Paperclip className="w-3.5 h-3.5 shrink-0" />
                  {file.file_name} ({formatBytes(Number(file.size_bytes))})
                </a>
              ))}
            </div>
          )}
          {row.feedback && (
            <div
              className="text-sm rounded-xl px-3 py-2"
              style={{
                background: C.base.surface,
                border: `1px solid ${C.base.border}`,
                color: C.base.textBody,
              }}
            >
              <div
                className="text-xs font-semibold uppercase tracking-wide mb-0.5"
                style={{ color: C.base.textFaint }}
              >
                {t("Umpan Balik Guru")}
              </div>
              {row.feedback}
            </div>
          )}
        </div>
      )}

      {locked ? (
        <div
          className="text-xs rounded-xl px-3.5 py-2.5"
          style={{ background: C.base.surfaceSoft, color: C.base.textMuted }}
        >
          {t("Tugas ini sudah dinilai sehingga tidak dapat dikumpulkan ulang.")}
        </div>
      ) : (
        <div className="space-y-3">
          <div
            className="text-xs font-semibold uppercase tracking-wide"
            style={{ color: C.base.textFaint }}
          >
            {row.submission_id ? t("Kumpulkan Ulang") : t("Kumpulkan Tugas")}
          </div>

          <textarea
            rows={4}
            value={draft.text}
            onChange={(e) => onTextChange(e.target.value)}
            placeholder={t("Tulis jawaban atau catatan pengerjaan di sini…")}
            className="w-full px-3.5 py-2.5 rounded-xl text-base sm:text-sm outline-none resize-y"
            style={{
              border: `1px solid ${C.base.border}`,
              background: C.base.surfaceAlt,
              color: C.base.text,
              boxShadow: S.inset,
            }}
          />

          {row.allow_file_upload ? (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <label
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-medium cursor-pointer min-h-[42px]"
                  style={{
                    background: C.base.surfaceSoft,
                    color: C.base.textMenuSoft,
                    border: `1px solid ${C.base.border}`,
                    opacity: uploading ? 0.6 : 1,
                  }}
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  {uploading ? t("Mengunggah…") : t("Tambah berkas")}
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    disabled={uploading}
                    onChange={(e) => onPickFiles(e.target.files)}
                  />
                </label>
                <span className="text-xs" style={{ color: C.base.textFaint }}>
                  {t("Maks {n} berkas · maks 50 MB per berkas", { n: MAX_FILES })}
                </span>
              </div>

              {draft.files.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {draft.files.map((file) => (
                    <span
                      key={file.url}
                      className="inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg"
                      style={{
                        background: C.brand.bg,
                        border: `1px solid ${C.brand.border}`,
                        color: C.brand.dark,
                      }}
                    >
                      <Paperclip className="w-3 h-3 shrink-0" />
                      {file.name} ({formatBytes(file.sizeBytes)})
                      <button
                        type="button"
                        onClick={() => onRemoveFile(file.url)}
                        className="p-0.5 rounded hover:opacity-80"
                        style={{ color: C.danger.text }}
                        aria-label={t("Hapus berkas")}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              className="text-xs rounded-xl px-3.5 py-2.5"
              style={{ background: C.base.surfaceSoft, color: C.base.textMuted }}
            >
              {t("Tugas ini hanya menerima jawaban teks.")}
            </div>
          )}

          {formError && (
            <div
              className="text-xs rounded-xl px-3.5 py-2.5"
              style={{
                background: C.danger.bgLight,
                border: `1px solid ${C.danger.border}`,
                color: C.danger.text,
              }}
            >
              {formError}
            </div>
          )}

          {lateBlocked && (
            <div
              className="flex items-start gap-2 text-xs rounded-xl px-3.5 py-2.5"
              style={{
                background: C.danger.bgLight,
                border: `1px solid ${C.danger.border}`,
                color: C.danger.text,
              }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {t(
                  "Batas waktu sudah lewat dan tugas ini tidak menerima pengumpulan terlambat.",
                )}
              </span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Btn variant="primary" disabled={busy || lateBlocked} onClick={onSubmit}>
              {submitting
                ? t("Mengirim…")
                : row.submission_id
                  ? t("Kumpulkan Ulang")
                  : t("Kumpulkan Tugas")}
            </Btn>
            {onClose && (
              <Btn variant="ghost" disabled={submitting} onClick={onClose}>
                {t("Tutup")}
              </Btn>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
