import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { BookOpen, CheckCircle2, Clock, FileText, PlayCircle } from "lucide-react";
import { fetchLearningModules, fetchSubjects, type LearningModuleRow, type SubjectRow } from "../../lib/api";
import { useI18n } from "../../i18n";
import { useDataTable, matchesSearch, type Accessors } from "../../hooks/useDataTable";
import { ResultCount, TablePagination } from "../../components/DataTable";
import {
  CollectionCoverFlowStage,
  CollectionDockStage,
  ViewModeSwitcher,
  useViewMode,
} from "../../components/CollectionViews";
import { subjectAccent } from "../../components/BankCard";
import { C, S, alpha } from "../../styles/tokens";

const LEARNING_PROGRESS_EVENT = "smartcbt:learning-progress-updated";

type StudentModuleSortKey = "newest" | "title" | "progress" | "minutes";

const MODULE_ACCESSORS: Accessors<LearningModuleRow, StudentModuleSortKey> = {
  newest: (m) => m.created_at || "",
  title: (m) => m.title || "",
  progress: (m) => (m.completed ? 100 : Number(m.max_scroll_percent) || 0),
  minutes: (m) => Number(m.estimated_minutes) || 0,
};

export default function StudentLearningModulesPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [modules, setModules] = useState<LearningModuleRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "not_started" | "in_progress" | "completed">("all");
  const [viewMode, setViewMode] = useViewMode("smartcbt:view:student-modules", "grid");

  const refreshModules = async () => {
    try {
      const [rows, subjectRows] = await Promise.all([
        fetchLearningModules(),
        fetchSubjects().catch(() => [] as SubjectRow[]),
      ]);
      setModules(rows);
      setSubjects(subjectRows);
      setError(null);
    } catch (err: any) {
      setError(err?.message || t("Gagal memuat modul."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshModules();

    const handleProgressUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ moduleId?: string; maxScrollPercent?: number; completed?: boolean }>).detail;
      if (!detail?.moduleId) return;

      setModules((current) => {
        const matched = current.some((module) => module.id === detail.moduleId);
        if (!matched) {
          void refreshModules();
          return current;
        }

        return current.map((module) =>
          module.id === detail.moduleId
            ? {
                ...module,
                max_scroll_percent: detail.maxScrollPercent ?? module.max_scroll_percent,
                completed: detail.completed ?? module.completed ?? false,
              }
            : module,
        );
      });
    };

    window.addEventListener(LEARNING_PROGRESS_EVENT, handleProgressUpdate);
    return () => {
      window.removeEventListener(LEARNING_PROGRESS_EVENT, handleProgressUpdate);
    };
  }, []);

  const subjectOptions = useMemo(() => {
    if (subjects.length > 0) return subjects;
    const map = new Map<number, SubjectRow>();
    for (const m of modules) {
      if (m.subject_id != null && m.subject_name) {
        map.set(Number(m.subject_id), {
          id: Number(m.subject_id),
          subject_code: m.subject_code ?? "",
          subject_name: m.subject_name,
        });
      }
    }
    return Array.from(map.values());
  }, [subjects, modules]);

  const filteredModules = useMemo(() => {
    return modules.filter((m) => {
      if (subjectFilter !== "all" && String(m.subject_id ?? "") !== subjectFilter) return false;
      const pct = Math.max(0, Math.min(100, Math.round(Number(m.max_scroll_percent) || 0)));
      const done = !!m.completed || pct >= 99;
      if (statusFilter === "completed" && !done) return false;
      if (statusFilter === "in_progress" && (done || pct <= 0)) return false;
      if (statusFilter === "not_started" && (done || pct > 0)) return false;
      return matchesSearch(m, search, [
        (x) => x.title,
        (x) => x.description,
        (x) => x.subject_name,
        (x) => x.teacher_name,
      ]);
    });
  }, [modules, subjectFilter, statusFilter, search]);

  const table = useDataTable<LearningModuleRow, StudentModuleSortKey>(filteredModules, {
    pageSize: 12,
    pageSizeOptions: [12, 24, 48, 96],
    initialSort: { key: "newest", dir: "desc" },
    accessors: MODULE_ACCESSORS,
  });

  const stats = useMemo(() => {
    let completedCount = 0;
    let inProgressCount = 0;
    for (const m of modules) {
      const pct = Math.round(Number(m.max_scroll_percent) || 0);
      if (m.completed || pct >= 99) completedCount += 1;
      else if (pct > 0) inProgressCount += 1;
    }
    return {
      total: modules.length,
      completed: completedCount,
      inProgress: inProgressCount,
      notStarted: Math.max(0, modules.length - completedCount - inProgressCount),
    };
  }, [modules]);

  const renderModuleCard = (module: LearningModuleRow, compactMode = false) => {
    const pct = Math.max(0, Math.min(100, Math.round(Number(module.max_scroll_percent) || 0)));
    const done = !!module.completed || pct >= 99;
    const accent = subjectAccent(module.subject_name || "Umum");
    const statusLabel = done
      ? t("Selesai dibaca")
      : pct > 0
        ? t("Sedang dibaca")
        : t("Belum dimulai");
    const statusBg = done ? C.ok.bg : pct > 0 ? C.brand.bg : C.base.surfaceSoft;
    const statusFg = done ? C.ok.dark : pct > 0 ? C.brand.dark : C.base.textMuted;

    return (
      <article
        key={module.id}
        className={`cbt-card ${compactMode ? "" : "cbt-card-hover"} rounded-2xl p-5 flex flex-col gap-3.5 transition-all`}
        style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 mb-1.5 text-xs">
              <span
                className="px-2 py-0.5 rounded-md font-semibold"
                style={{ background: statusBg, color: statusFg }}
              >
                {statusLabel}
              </span>
              {module.subject_name && (
                <span className="font-semibold truncate" style={{ color: accent }}>
                  {module.subject_name}
                </span>
              )}
            </div>
            <h2 className="font-semibold text-base line-clamp-2" style={{ color: C.base.text }}>
              {module.title}
            </h2>
          </div>
        </div>

        {module.description ? (
          <p className="text-xs sm:text-sm line-clamp-2 leading-relaxed" style={{ color: C.base.textMuted }}>
            {module.description}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: C.base.textFaint }}>
          {module.teacher_name && <span>{module.teacher_name}</span>}
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Clock className="w-3.5 h-3.5" />
            {module.estimated_minutes} {t("menit")}
          </span>
          {module.attachment_name && (
            <span className="inline-flex items-center gap-1 truncate max-w-[180px]" style={{ color: C.brand.dark }}>
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{module.attachment_name}</span>
            </span>
          )}
        </div>

        {/* Reading progress */}
        <div>
          <div className="flex justify-between text-xs mb-1.5 tabular-nums">
            <span style={{ color: C.base.textMuted }}>{t("Progres baca")}</span>
            <span className="font-semibold" style={{ color: done ? C.ok.dark : C.brand.dark }}>
              {done ? "100%" : `${pct}%`}
            </span>
          </div>
          <div className="h-2 rounded-full overflow-hidden" style={{ background: C.base.surfaceSoft }}>
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${done ? 100 : pct}%`,
                background: done ? C.ok.main : C.brand.main,
              }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate(`/student/modules/${module.id}`)}
          className="mt-auto w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold transition-all hover:opacity-90 active:scale-[0.99] min-h-[42px]"
          style={{
            background: done ? C.base.surfaceSoft : C.brand.main,
            color: done ? C.base.text : "#FFFFFF",
            border: done ? `1px solid ${C.base.border}` : "none",
            boxShadow: done ? S.control : S.btnPrimary,
          }}
        >
          {done ? <CheckCircle2 className="w-4 h-4" /> : <PlayCircle className="w-4 h-4" />}
          {done ? t("Baca Ulang") : pct > 0 ? t("Lanjutkan Membaca") : t("Buka Materi")}
        </button>
      </article>
    );
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-widest" style={{ color: C.base.textFaint }}>
            Learning Management
          </div>
          <h1 className="mt-1 text-2xl font-bold" style={{ color: C.base.text, fontFamily: "var(--font-serif)" }}>
            {t("Modul Belajar")}
          </h1>
          <p className="mt-1 text-sm" style={{ color: C.base.textMuted }}>
            {t("Jelajahi materi pembelajaran dari guru dengan tampilan Grid, Dock, atau Cover Flow.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
          <div
            className="px-3 py-2 rounded-xl"
            style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, color: C.base.textMuted }}
          >
            {t("Total")}: <strong style={{ color: C.base.text }}>{stats.total}</strong>
          </div>
          <div
            className="px-3 py-2 rounded-xl"
            style={{ background: C.ok.bgLight, border: `1px solid ${C.ok.border}`, color: C.ok.dark }}
          >
            {t("Selesai")}: <strong>{stats.completed}</strong>
          </div>
          <div
            className="px-3 py-2 rounded-xl"
            style={{ background: C.brand.bg, border: `1px solid ${C.brand.borderSoft}`, color: C.brand.dark }}
          >
            {t("Sedang dibaca")}: <strong>{stats.inProgress}</strong>
          </div>
        </div>
      </header>

      {error && (
        <div className="rounded-xl px-4 py-3 text-sm" style={{ background: C.danger.bgLight, border: `1px solid ${C.danger.border}`, color: C.danger.text }}>
          {error}
        </div>
      )}

      {/* Balanced 2-row filter toolbar & view switcher */}
      <div
        className="cbt-card rounded-2xl p-3.5 space-y-2.5"
        style={{ background: C.base.surface, border: `1px solid ${C.base.border}`, boxShadow: S.card }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              table.reset();
            }}
            placeholder={t("Cari judul, ringkasan, mapel, atau guru...")}
            aria-label={t("Cari modul")}
            className="min-w-[200px] flex-1 rounded-xl px-3.5 py-2 text-base sm:text-sm outline-none"
            style={{ background: C.base.surfaceMuted, border: `1px solid ${C.base.border}`, color: C.base.text, boxShadow: S.inset }}
          />
          <div className="flex items-center gap-2.5 flex-wrap">
            <ResultCount count={filteredModules.length} label={`${filteredModules.length} modul`} />
            <ViewModeSwitcher value={viewMode} onChange={setViewMode} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={subjectFilter}
            onChange={(event) => {
              setSubjectFilter(event.target.value);
              table.reset();
            }}
            aria-label={t("Filter mata pelajaran")}
            className="min-w-[150px] flex-1 sm:flex-none rounded-xl px-3 py-2 text-base sm:text-sm outline-none"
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
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as typeof statusFilter);
              table.reset();
            }}
            aria-label={t("Filter progres modul")}
            className="min-w-[150px] flex-1 sm:flex-none rounded-xl px-3 py-2 text-base sm:text-sm outline-none"
            style={{ background: C.base.surfaceAlt, border: `1px solid ${C.base.border}`, color: C.base.text, boxShadow: S.inset }}
          >
            <option value="all">{t("Semua status")}</option>
            <option value="not_started">{t("Belum dimulai")}</option>
            <option value="in_progress">{t("Sedang dibaca")}</option>
            <option value="completed">{t("Selesai dibaca")}</option>
          </select>
          <select
            value={table.sort ? `${table.sort.key}:${table.sort.dir}` : "newest:desc"}
            onChange={(event) => {
              const [key, dir] = event.target.value.split(":");
              if (!key) return;
              table.setSort({ key: key as StudentModuleSortKey, dir: dir as "asc" | "desc" });
            }}
            aria-label={t("Urutkan modul")}
            className="min-w-[160px] flex-1 sm:flex-none rounded-xl px-3 py-2 text-base sm:text-sm outline-none"
            style={{ background: C.base.surfaceAlt, border: `1px solid ${C.base.border}`, color: C.base.text, boxShadow: S.inset }}
          >
            <option value="newest:desc">{t("Terbaru")}</option>
            <option value="title:asc">{t("Judul A-Z")}</option>
            <option value="progress:desc">{t("Progres tertinggi")}</option>
            <option value="minutes:asc">{t("Waktu baca tersingkat")}</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-52 rounded-2xl animate-pulse" style={{ background: C.base.surfaceSoft }} />
          ))}
        </div>
      ) : table.rows.length === 0 ? (
        <div
          className="cbt-card rounded-2xl p-10 text-center flex flex-col items-center gap-2"
          style={{ background: C.base.surface, border: `1px dashed ${C.base.dashed}`, color: C.base.textMuted }}
        >
          <div className="w-11 h-11 rounded-xl flex items-center justify-center" style={{ background: C.base.surfaceSoft, color: C.base.textFaint }}>
            <BookOpen className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium" style={{ color: C.base.text }}>
            {modules.length === 0 ? t("Belum ada modul belajar untuk kelasmu.") : t("Tidak ada modul yang cocok dengan filter.")}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {viewMode === "dock" && (
            <CollectionDockStage
              items={table.rows}
              getKey={(m) => m.id}
              dockTitle={t("Dock Modul Belajar")}
              getTileLabel={(m) => m.title}
              renderStage={(module) => renderModuleCard(module, true)}
              renderDockTile={(module) => {
                const pct = Math.max(0, Math.min(100, Math.round(Number(module.max_scroll_percent) || 0)));
                const done = !!module.completed || pct >= 99;
                const accent = subjectAccent(module.subject_name || "Umum");
                return (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-semibold truncate" style={{ color: accent }}>
                        {module.subject_name || t("Umum")}
                      </span>
                      <span
                        className="text-[10px] font-semibold tabular-nums"
                        style={{ color: done ? C.ok.dark : C.brand.dark }}
                      >
                        {done ? "100%" : `${pct}%`}
                      </span>
                    </div>
                    <div className="text-xs font-semibold line-clamp-2 leading-snug" style={{ color: C.base.text }}>
                      {module.title}
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden" style={{ background: C.base.surfaceSoft }}>
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${done ? 100 : pct}%`, background: done ? C.ok.main : C.brand.main }}
                      />
                    </div>
                  </div>
                );
              }}
            />
          )}

          {viewMode === "coverflow" && (
            <CollectionCoverFlowStage
              items={table.rows}
              getKey={(m) => m.id}
              getTitle={(m) => m.title}
              getSubtitle={(m) => {
                const pct = Math.max(0, Math.min(100, Math.round(Number(m.max_scroll_percent) || 0)));
                const done = !!m.completed || pct >= 99;
                return `${m.subject_name || t("Umum")} · ${m.estimated_minutes} ${t("menit")} · ${done ? t("Selesai") : `${pct}%`}`;
              }}
              cardWidth={410}
              stageHeight={380}
              renderCard={(module, { isCenter }) => (
                <div
                  style={{
                    borderRadius: 16,
                    boxShadow: isCenter ? S.elevated : S.card,
                    border: isCenter ? `1px solid ${alpha(C.brand.main, 45)}` : undefined,
                  }}
                >
                  {renderModuleCard(module, true)}
                </div>
              )}
            />
          )}

          {viewMode === "grid" && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {table.rows.map((module) => renderModuleCard(module))}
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
    </div>
  );
}
