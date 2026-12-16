"use client";

import { useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  Download,
  Calendar as CalendarIcon,
  FileText,
  CheckCircle2,
  AlertCircle,
  X,
  Printer,
  BarChart3,
  ClipboardList,
  MapPin,
  Stethoscope,
} from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

export type ConsultationReportType =
  | "summary"
  | "accomplishment"
  | "barangay"
  | "veterinarian";

export interface ConsultationReportRow {
  id: string;
  encounterNo: string;
  date: string;
  time: string;
  createdAt?: string;
  category: "consultation" | "vaccination" | "spay-neuter";
  petName: string;
  species: string;
  breed: string;
  ownerName: string;
  ownerContact: string;
  ownerBarangay: string;
  vetName: string;
  diagnosis: string;
  treatment: string;
  medication: string;
  status: string;
  serviceType?: string;
  chiefComplaint?: string;
  isOverdue?: boolean;
}

interface ConsultationReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: ConsultationReportRow[];
}

const MONTHS = [
  { value: "0", label: "January" },
  { value: "1", label: "February" },
  { value: "2", label: "March" },
  { value: "3", label: "April" },
  { value: "4", label: "May" },
  { value: "5", label: "June" },
  { value: "6", label: "July" },
  { value: "7", label: "August" },
  { value: "8", label: "September" },
  { value: "9", label: "October" },
  { value: "10", label: "November" },
  { value: "11", label: "December" },
];

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 6 }, (_, i) => (CURRENT_YEAR - i).toString());

const REPORT_TYPES: { value: ConsultationReportType; label: string; description: string; icon: typeof FileText }[] = [
  {
    value: "summary",
    label: "Clinical Encounter Summary",
    description: "Overall totals with a detailed encounter list. Best for daily/period records.",
    icon: ClipboardList,
  },
  {
    value: "accomplishment",
    label: "Service Accomplishment Report",
    description: "Counts by service type and status. Useful for monthly accomplishment reporting.",
    icon: BarChart3,
  },
  {
    value: "barangay",
    label: "Barangay Distribution Report",
    description: "Encounters grouped by barangay to see where patients come from.",
    icon: MapPin,
  },
  {
    value: "veterinarian",
    label: "Veterinarian Activity Report",
    description: "Encounters handled per attending veterinarian.",
    icon: Stethoscope,
  },
];

function categoryLabel(cat: string) {
  if (cat === "vaccination") return "Anti-Rabies Vaccination";
  if (cat === "spay-neuter") return "Spay & Neuter (Kapon)";
  return "EMR Consultation";
}

function statusLabel(status: string) {
  const map: Record<string, string> = {
    scheduled: "Scheduled",
    waiting: "Waiting",
    "in-consultation": "In Consultation",
    treatment: "Treatment",
    completed: "Completed",
  };
  return map[status] || status;
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeCsv(val: unknown) {
  if (val === null || val === undefined) return "";
  const str = String(val).replace(/"/g, '""');
  return `"${str}"`;
}

function safeDate(raw: string | undefined | null) {
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function normalizeBarangay(value: string | undefined | null) {
  const raw = (value || "Unspecified").trim() || "Unspecified";
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);

  // Prefer an explicit barangay label if present
  const brgyPart = parts.find((p) => /\b(brgy\.?|barangay)\b/i.test(p));
  if (brgyPart) {
    return brgyPart.replace(/^barangay\s*/i, "Brgy. ").replace(/^brgy\.?\s*/i, "Brgy. ").replace(/\s+/g, " ").trim() || "Unspecified";
  }

  // Otherwise ignore street-like parts and use the barangay-looking part
  const isStreetLike = (p: string) =>
    /\b(st\.?|street|ave\.?|avenue|rd\.?|road|drive|dr\.?|lane|ln\.?|block|blk|lot|subd\.?|subdivision)\b/i.test(p) ||
    /^\d+\s+/.test(p) ||
    /\d+(st|nd|rd|th)\b/i.test(p);

  const nonStreet = parts.find((p) => !isStreetLike(p));
  const base = (nonStreet || parts[0] || raw).replace(/\s+/g, " ").trim();
  return base || "Unspecified";
}

export function ConsultationReportDialog({ open, onOpenChange, data }: ConsultationReportDialogProps) {
  const [reportType, setReportType] = useState<ConsultationReportType>("summary");
  const [dateMode, setDateMode] = useState<"ALL" | "DAY" | "MONTH" | "YEAR" | "RANGE">("MONTH");
  const [selectedDayDate, setSelectedDayDate] = useState<Date>(new Date());
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth().toString());
  const [selectedYear, setSelectedYear] = useState(CURRENT_YEAR.toString());
  const [dateRangeStartDate, setDateRangeStartDate] = useState<Date>(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  );
  const [dateRangeEndDate, setDateRangeEndDate] = useState<Date>(() => new Date());
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [includeTable, setIncludeTable] = useState(true);

  const selectedDayStr = useMemo(() => format(selectedDayDate, "yyyy-MM-dd"), [selectedDayDate]);
  const dateRangeStartStr = useMemo(() => format(dateRangeStartDate, "yyyy-MM-dd"), [dateRangeStartDate]);
  const dateRangeEndStr = useMemo(() => format(dateRangeEndDate, "yyyy-MM-dd"), [dateRangeEndDate]);

  const filteredData = useMemo(() => {
    return data.filter((item) => {
      const rawDate = item.date || item.createdAt;
      const itemDate = safeDate(rawDate);
      if (dateMode !== "ALL") {
        if (!itemDate) return false;
        if (dateMode === "DAY") {
          if (format(itemDate, "yyyy-MM-dd") !== selectedDayStr) return false;
        } else if (dateMode === "MONTH") {
          const m = parseInt(selectedMonth, 10);
          const y = parseInt(selectedYear, 10);
          if (itemDate.getMonth() !== m || itemDate.getFullYear() !== y) return false;
        } else if (dateMode === "YEAR") {
          const y = parseInt(selectedYear, 10);
          if (itemDate.getFullYear() !== y) return false;
        } else if (dateMode === "RANGE") {
          const itemDayStr = format(itemDate, "yyyy-MM-dd");
          if (dateRangeStartStr && itemDayStr < dateRangeStartStr) return false;
          if (dateRangeEndStr && itemDayStr > dateRangeEndStr) return false;
        }
      }

      if (categoryFilter !== "ALL" && item.category !== categoryFilter) return false;
      if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
      return true;
    }).sort((a, b) => {
      const da = safeDate(a.date)?.getTime() ?? 0;
      const db = safeDate(b.date)?.getTime() ?? 0;
      if (da !== db) return da - db;
      return (a.time || "").localeCompare(b.time || "");
    });
  }, [data, dateMode, selectedDayStr, selectedMonth, selectedYear, dateRangeStartStr, dateRangeEndStr, categoryFilter, statusFilter]);

  const filterSummary = useMemo(() => {
    const parts: string[] = [];
    if (dateMode === "ALL") parts.push("All Time");
    else if (dateMode === "DAY") parts.push(`Day: ${format(selectedDayDate, "MMMM d, yyyy")}`);
    else if (dateMode === "MONTH") parts.push(`Month: ${MONTHS[parseInt(selectedMonth, 10)]?.label} ${selectedYear}`);
    else if (dateMode === "YEAR") parts.push(`Year: ${selectedYear}`);
    else if (dateMode === "RANGE") parts.push(`${format(dateRangeStartDate, "MMM d, yyyy")} to ${format(dateRangeEndDate, "MMM d, yyyy")}`);
    if (categoryFilter !== "ALL") parts.push(`Category: ${categoryLabel(categoryFilter)}`);
    if (statusFilter !== "ALL") parts.push(`Status: ${statusLabel(statusFilter)}`);
    return parts.join(" | ");
  }, [dateMode, selectedDayDate, selectedMonth, selectedYear, dateRangeStartDate, dateRangeEndDate, categoryFilter, statusFilter]);

  const stats = useMemo(() => {
    const total = filteredData.length;
    const completed = filteredData.filter((r) => r.status === "completed").length;
    const waiting = filteredData.filter((r) => r.status === "waiting" || r.status === "scheduled").length;
    const inProgress = filteredData.filter((r) => r.status === "in-consultation" || r.status === "treatment").length;
    const consultations = filteredData.filter((r) => r.category === "consultation").length;
    const vaccinations = filteredData.filter((r) => r.category === "vaccination").length;
    const surgeries = filteredData.filter((r) => r.category === "spay-neuter").length;
    const overdue = filteredData.filter((r) => r.isOverdue).length;
    const dogs = filteredData.filter((r) => (r.species || "").toLowerCase() === "dog").length;
    const cats = filteredData.filter((r) => (r.species || "").toLowerCase() === "cat").length;
    const otherSpecies = total - dogs - cats;
    return { total, completed, waiting, inProgress, consultations, vaccinations, surgeries, overdue, dogs, cats, otherSpecies };
  }, [filteredData]);

  const selectedReport = REPORT_TYPES.find((r) => r.value === reportType)!;


  const buildGroupedRows = () => {
    if (reportType === "barangay") {
      const map = new Map<string, { name: string; rows: ConsultationReportRow[] }>();
      for (const row of filteredData) {
        const name = normalizeBarangay(row.ownerBarangay);
        const key = name.toLowerCase();
        if (!map.has(key)) map.set(key, { name, rows: [] });
        map.get(key)!.rows.push(row);
      }
      return Array.from(map.values())
        .sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
    }
    if (reportType === "veterinarian") {
      const map = new Map<string, ConsultationReportRow[]>();
      for (const row of filteredData) {
        const key = (row.vetName || "Unassigned").trim() || "Unassigned";
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(row);
      }
      return Array.from(map.entries())
        .map(([name, rows]) => ({ name, rows }))
        .sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
    }
    return [] as { name: string; rows: ConsultationReportRow[] }[];
  };

  const buildReportHtml = () => {
    const generatedAt = format(new Date(), "MMMM d, yyyy h:mm a");
    const groups = buildGroupedRows();

    const summaryCards = `
      <div class="stats">
        <div class="stat"><div class="stat-label">Total Encounters</div><div class="stat-value">${stats.total}</div></div>
        <div class="stat"><div class="stat-label">Dogs</div><div class="stat-value">${stats.dogs}</div></div>
        <div class="stat"><div class="stat-label">Cats</div><div class="stat-value">${stats.cats}</div></div>
        <div class="stat"><div class="stat-label">Other Species</div><div class="stat-value">${stats.otherSpecies}</div></div>
        <div class="stat"><div class="stat-label">Completed</div><div class="stat-value">${stats.completed}</div></div>
        <div class="stat"><div class="stat-label">In Progress</div><div class="stat-value">${stats.inProgress}</div></div>
        <div class="stat"><div class="stat-label">Waiting / Scheduled</div><div class="stat-value">${stats.waiting}</div></div>
        <div class="stat"><div class="stat-label">Overdue</div><div class="stat-value">${stats.overdue}</div></div>
      </div>
    `;

    const detailTable = (rows: ConsultationReportRow[]) => `
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Encounter No.</th>
            <th>Date</th>
            <th>Time</th>
            <th>Category</th>
            <th>Pet / Species</th>
            <th>Owner</th>
            <th>Barangay</th>
            <th>Diagnosis / Service</th>
            <th>Attending Vet</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r, i) => `
            <tr>
              <td>${i + 1}</td>
              <td class="mono">${escapeHtml(r.encounterNo || "-")}</td>
              <td>${escapeHtml(r.date || "-")}</td>
              <td>${escapeHtml(r.time || "-")}</td>
              <td>${escapeHtml(categoryLabel(r.category))}</td>
              <td><div class="strong">${escapeHtml(r.petName || "-")}</div><div class="muted">${escapeHtml(r.species || "")}${r.breed ? ` / ${escapeHtml(r.breed)}` : ""}</div></td>
              <td><div>${escapeHtml(r.ownerName || "-")}</div><div class="muted">${escapeHtml(r.ownerContact || "")}</div></td>
              <td>${escapeHtml(r.ownerBarangay || "-")}</td>
              <td><div>${escapeHtml(r.diagnosis || r.serviceType || "-")}</div>${r.chiefComplaint ? `<div class="muted">CC: ${escapeHtml(r.chiefComplaint)}</div>` : ""}</td>
              <td>${escapeHtml(r.vetName || "-")}</td>
              <td><span class="pill pill-${escapeHtml(r.status)}">${escapeHtml(statusLabel(r.status))}</span></td>
            </tr>
          `).join("")}
          ${rows.length === 0 ? `<tr><td colspan="11" class="empty">No records found for the selected filters.</td></tr>` : ""}
        </tbody>
      </table>
    `;

    const renderSimple = (title: string, rows: {label: string; count: number}[]) => `
      <div class="panel">
        <h3>${escapeHtml(title)}</h3>
        <table class="compact">
          <thead><tr><th>Category</th><th class="right">Count</th></tr></thead>
          <tbody>
            ${rows.map(r => `<tr><td>${escapeHtml(r.label)}</td><td class="right mono">${r.count}</td></tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;

    const bySpecies = [
      { label: "Dogs", count: stats.dogs },
      { label: "Cats", count: stats.cats },
      { label: "Other Species", count: stats.otherSpecies },
    ];
    const byCategory = [
      { label: "EMR Consultations", count: stats.consultations },
      { label: "Anti-Rabies Vaccination", count: stats.vaccinations },
      { label: "Spay & Neuter (Kapon)", count: stats.surgeries },
    ];
    const byStatus = [
      { label: "Scheduled / Waiting", count: stats.waiting },
      { label: "In Consultation / Treatment", count: stats.inProgress },
      { label: "Completed", count: stats.completed },
      { label: "Overdue (pending past schedule)", count: stats.overdue },
    ];

    // Barangay breakdown (top 10) for quick understanding
    const barangayMap = new Map<string, { label: string; count: number }>();
    for (const row of filteredData) {
      const label = normalizeBarangay(row.ownerBarangay);
      const key = label.toLowerCase();
      const existing = barangayMap.get(key);
      if (existing) existing.count += 1;
      else barangayMap.set(key, { label, count: 1 });
    }
    const barangayRows = Array.from(barangayMap.values())
      .sort((a,b) => b.count - a.count || a.label.localeCompare(b.label));
    const topBarangays = barangayRows.slice(0, 10);
    if (barangayRows.length > 10) {
      const rest = barangayRows.slice(10).reduce((s, r) => s + r.count, 0);
      topBarangays.push({ label: "Other Barangays", count: rest });
    }

    const accomplishmentSection = () => `
      <div class="grid-2">
        ${renderSimple("Patients by Species", bySpecies)}
        ${renderSimple("Breakdown by Service Category", byCategory)}
      </div>
      <div class="grid-2" style="margin-top:10px;">
        ${renderSimple("Breakdown by Encounter Status", byStatus)}
        ${renderSimple("Top Barangays (Where Patients Come From)", topBarangays.length ? topBarangays : [{label:"No data",count:0}])}
      </div>
      ${includeTable ? `<div class="section-title">Detailed Encounter List</div>${detailTable(filteredData)}` : ""}
    `;

    const groupedSection = (label: string) => `
      <div class="grid-2">
        ${renderSimple("Patients by Species", bySpecies)}
        ${renderSimple("Breakdown by Service Category", byCategory)}
      </div>
      <div class="panel" style="margin-top:10px;">
        <h3>${escapeHtml(label)} Summary</h3>
        <table class="compact">
          <thead><tr><th>${escapeHtml(label)}</th><th class="right">Total</th><th class="right">Dogs</th><th class="right">Cats</th><th class="right">Completed</th><th class="right">In Progress</th><th class="right">Waiting</th></tr></thead>
          <tbody>
            ${groups.map(g => {
              const dogs = g.rows.filter(r => (r.species||'').toLowerCase()==='dog').length;
              const cats = g.rows.filter(r => (r.species||'').toLowerCase()==='cat').length;
              const completed = g.rows.filter(r => r.status === "completed").length;
              const inProg = g.rows.filter(r => r.status === "in-consultation" || r.status === "treatment").length;
              const waiting = g.rows.filter(r => r.status === "waiting" || r.status === "scheduled").length;
              return `<tr><td>${escapeHtml(g.name)}</td><td class="right mono">${g.rows.length}</td><td class="right mono">${dogs}</td><td class="right mono">${cats}</td><td class="right mono">${completed}</td><td class="right mono">${inProg}</td><td class="right mono">${waiting}</td></tr>`;
            }).join("")}
            ${groups.length === 0 ? `<tr><td colspan="7" class="empty">No records found for the selected filters.</td></tr>` : ""}
          </tbody>
        </table>
      </div>
      ${includeTable ? groups.map(g => `
        <div class="section-title">${escapeHtml(label)}: ${escapeHtml(g.name)} <span class="muted" style="font-weight:500;">(${g.rows.length} record${g.rows.length === 1 ? "" : "s"})</span></div>
        ${detailTable(g.rows)}
      `).join("") : ""}
    `;

    const bodyContent = reportType === "summary"
      ? `
        ${summaryCards}
        <div class="grid-2">
          ${renderSimple("Patients by Species", bySpecies)}
          ${renderSimple("Breakdown by Service Category", byCategory)}
        </div>
        <div class="grid-2" style="margin-top:10px;">
          ${renderSimple("Breakdown by Encounter Status", byStatus)}
          ${renderSimple("Top Barangays (Where Patients Come From)", topBarangays.length ? topBarangays : [{label:"No data",count:0}])}
        </div>
        ${includeTable ? `<div class="section-title">Detailed Encounter List</div>${detailTable(filteredData)}` : ""}
      `
      : reportType === "accomplishment"
        ? `${summaryCards}${accomplishmentSection()}`
        : reportType === "barangay"
          ? `${summaryCards}${groupedSection("Barangay")}`
          : `${summaryCards}${groupedSection("Veterinarian")}`;

    return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(selectedReport.label)} - CVO</title>
  <style>
    @page { size: A4 landscape; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 0; font-size: 11px; line-height: 1.35; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1f4b2c; padding-bottom: 10px; margin-bottom: 12px; gap: 16px; }
    .brand { font-size: 11px; color: #1f4b2c; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
    .title { font-size: 20px; font-weight: 800; margin: 4px 0 2px; color: #14291a; }
    .subtitle { color: #444; font-size: 11px; }
    .meta { text-align: right; font-size: 10px; color: #444; }
    .meta strong { color: #111; }
    .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 10px 0 14px; }
    .stat { border: 1px solid #d7ddd9; border-radius: 8px; padding: 8px 10px; background: #fafcfb; }
    .stat-label { font-size: 9px; color: #555; text-transform: uppercase; letter-spacing: .03em; font-weight: 700; }
    .stat-value { font-size: 20px; font-weight: 800; color: #1f4b2c; margin-top: 2px; line-height: 1.1; }
    .section-title { font-size: 12px; font-weight: 800; color: #1f4b2c; margin: 14px 0 6px; padding-bottom: 4px; border-bottom: 1px solid #d7ddd9; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
    th, td { border: 1px solid #d7ddd9; padding: 5px 6px; vertical-align: top; text-align: left; }
    th { background: #eef5f0; color: #1f3b29; font-weight: 700; font-size: 9px; text-transform: uppercase; letter-spacing: .02em; }
    tr:nth-child(even) td { background: #fbfdfc; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 9px; }
    .muted { color: #666; font-size: 9px; margin-top: 2px; }
    .strong { font-weight: 700; }
    .right { text-align: right; }
    .empty { text-align: center; color: #666; padding: 16px; font-style: italic; }
    .pill { display: inline-block; padding: 2px 6px; border-radius: 999px; font-size: 8.5px; font-weight: 700; border: 1px solid #ccc; white-space: nowrap; }
    .pill-completed { background: #e8f5ec; color: #1f5f35; border-color: #b9d8c5; }
    .pill-waiting, .pill-scheduled { background: #fff8e6; color: #8a5a00; border-color: #f0dea8; }
    .pill-in-consultation, .pill-treatment { background: #eaf2ff; color: #1f4f8a; border-color: #c7d9f5; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 8px; }
    .panel { border: 1px solid #d7ddd9; border-radius: 8px; padding: 10px; background: #fff; }
    .panel h3 { margin: 0 0 8px; font-size: 11px; color: #1f4b2c; }
    table.compact th, table.compact td { padding: 5px 8px; }
    .footer { margin-top: 18px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 24px; font-size: 10px; }
    .sig { margin-top: 28px; border-top: 1px solid #333; padding-top: 4px; }
    .sig-label { font-weight: 700; }
    .sig-sub { color: #555; font-size: 9px; margin-top: 2px; }
    .note { margin-top: 10px; font-size: 9px; color: #666; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">Republic of the Philippines &bull; Cagayan de Oro City</div>
      <div class="brand">City Veterinary Office</div>
      <div class="title">${escapeHtml(selectedReport.label)}</div>
      <div class="subtitle">Clinical Encounters & EMR Records</div>
    </div>
    <div class="meta">
      <div><strong>Period / Filter:</strong> ${escapeHtml(filterSummary)}</div>
      <div><strong>Generated:</strong> ${escapeHtml(generatedAt)}</div>
      <div><strong>Total Records:</strong> ${filteredData.length}</div>
      <div><strong>Dogs:</strong> ${stats.dogs} &nbsp;|&nbsp; <strong>Cats:</strong> ${stats.cats} &nbsp;|&nbsp; <strong>Other:</strong> ${stats.otherSpecies}</div>
    </div>
  </div>
  ${bodyContent}
  <div class="note">This is a system-generated report from SyncVet CVO. Records shown are based on the selected filters at the time of generation.</div>
  <div class="footer">
    <div><div class="sig"><div class="sig-label">Prepared by</div><div class="sig-sub">Name / Signature / Date</div></div></div>
    <div><div class="sig"><div class="sig-label">Reviewed by</div><div class="sig-sub">Name / Signature / Date</div></div></div>
    <div><div class="sig"><div class="sig-label">Noted by</div><div class="sig-sub">City Veterinarian / Authorized Officer</div></div></div>
  </div>
</body>
</html>`;
  };

  const handlePrintReport = () => {
    const html = buildReportHtml();
    const win = window.open("", "_blank");
    if (!win) {
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `CVO-${reportType}-report-${format(new Date(), "yyyy-MM-dd")}.html`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    // Give the new window a moment to render before printing
    win.onload = () => { win.focus(); win.print(); };
    // Fallback for browsers that don't fire onload reliably on about:blank
    setTimeout(() => { try { win.focus(); win.print(); } catch {} }, 400);
  };

  const handleDownloadWord = () => {
    const html = buildReportHtml();
    const styleMatch = html.match(/<style>[\s\S]*?<\/style>/i);
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const styles = styleMatch ? styleMatch[0] : "";
    const body = bodyMatch ? bodyMatch[1] : html;
    const wordHtml = `<!doctype html><html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset="utf-8">${styles}</head><body>${body}</body></html>`;
    const blob = new Blob(['\ufeff', wordHtml], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `CVO-${reportType}-report-${format(new Date(), 'yyyy-MM-dd')}.doc`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="w-[95vw] sm:max-w-[760px] md:max-w-[900px] lg:max-w-[980px] rounded-2xl bg-card border-border p-5 sm:p-6 shadow-2xl overflow-y-auto max-h-[90vh] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      >
        <DialogHeader className="space-y-0 pb-3 border-b border-border/60 !pr-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-primary font-bold min-w-0">
              <FileText className="size-5 shrink-0" />
              <DialogTitle className="text-base sm:text-lg font-bold text-foreground truncate">
                Generate Clinical Report
              </DialogTitle>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleDownloadWord}
                disabled={filteredData.length === 0}
                className={cn(
                  "size-8 rounded-full border border-border/60 transition-all shadow-xs cursor-pointer",
                  filteredData.length === 0
                    ? "opacity-40 cursor-not-allowed"
                    : "bg-muted/40 text-foreground hover:bg-muted hover:scale-105 active:scale-95"
                )}
                title="Download Word report (.doc)"
                aria-label="Download Word report"
              >
                <Download className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handlePrintReport}
                disabled={filteredData.length === 0}
                className={cn(
                  "size-8 rounded-full border border-border/60 transition-all shadow-xs cursor-pointer",
                  filteredData.length === 0
                    ? "opacity-40 cursor-not-allowed"
                    : "bg-primary/10 text-primary hover:bg-primary hover:text-primary-foreground hover:scale-105 active:scale-95"
                )}
                title="Print / Save as PDF"
                aria-label="Print or save as PDF"
              >
                <Printer className="size-4" />
              </Button>
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 rounded-full border border-border/60 hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer transition-all hover:scale-105 active:scale-95"
                  title="Close"
                  aria-label="Close"
                >
                  <X className="size-4" />
                </Button>
              </DialogClose>
            </div>
          </div>
          <DialogDescription className="text-xs text-muted-foreground leading-snug pt-1">
            Create a practical report for the vet office. Filter by period, then download or print.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-3 text-xs">
          {/* Report type */}
          <div className="space-y-2">
            <Label className="text-xs font-bold text-foreground">Report Type</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {REPORT_TYPES.map((rt) => {
                const Icon = rt.icon;
                const active = reportType === rt.value;
                return (
                  <button
                    key={rt.value}
                    type="button"
                    onClick={() => setReportType(rt.value)}
                    className={cn(
                      "text-left rounded-xl border p-3 transition-all cursor-pointer",
                      active
                        ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                        : "border-border/70 bg-background hover:bg-muted/40"
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <Icon className={cn("size-4 mt-0.5 shrink-0", active ? "text-primary" : "text-muted-foreground")} />
                      <div className="min-w-0">
                        <p className={cn("text-xs font-semibold leading-tight", active ? "text-foreground" : "text-foreground/90")}>{rt.label}</p>
                        <p className="text-[10.5px] text-muted-foreground leading-snug mt-0.5">{rt.description}</p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Date filter */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <CalendarIcon className="size-3.5 text-primary" />
                <span>Reporting Period</span>
              </Label>
              <Badge variant="outline" className="text-[10px] font-mono px-1.5 py-0 font-semibold">
                {dateMode}
              </Badge>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {[
                { value: "ALL", label: "All" },
                { value: "DAY", label: "Day" },
                { value: "MONTH", label: "Month" },
                { value: "YEAR", label: "Year" },
                { value: "RANGE", label: "Range" },
              ].map((mode) => (
                <button
                  key={mode.value}
                  type="button"
                  onClick={() => setDateMode(mode.value as any)}
                  className={cn(
                    "h-8 rounded-lg text-xs font-semibold transition-all border cursor-pointer",
                    dateMode === mode.value
                      ? "bg-primary text-primary-foreground border-primary shadow-xs font-bold"
                      : "bg-background text-muted-foreground hover:bg-muted border-border/70 hover:text-foreground"
                  )}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            {dateMode === "DAY" && (
              <div className="pt-1 space-y-1">
                <Label className="text-[11px] text-muted-foreground block font-medium">Select Specific Date</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button type="button" variant="outline" className="w-full justify-start text-left font-medium h-9 text-xs bg-background hover:bg-muted/50 border-border/70 cursor-pointer">
                      <CalendarIcon className="mr-2 size-3.5 text-primary shrink-0" />
                      <span>{format(selectedDayDate, "EEEE, MMMM d, yyyy")}</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0 z-[170]" align="start">
                    <Calendar mode="single" selected={selectedDayDate} onSelect={(date) => date && setSelectedDayDate(date)} />
                  </PopoverContent>
                </Popover>
              </div>
            )}

            {dateMode === "MONTH" && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground block font-medium">Month</Label>
                  <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                    <SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder="Month" /></SelectTrigger>
                    <SelectContent className="z-[170] max-h-56">
                      {MONTHS.map((m) => (<SelectItem key={m.value} value={m.value} className="text-xs">{m.label}</SelectItem>))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground block font-medium">Year</Label>
                  <Select value={selectedYear} onValueChange={setSelectedYear}>
                    <SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder="Year" /></SelectTrigger>
                    <SelectContent className="z-[170] max-h-56">
                      {YEARS.map((y) => (<SelectItem key={y} value={y} className="text-xs">{y}</SelectItem>))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {dateMode === "YEAR" && (
              <div className="pt-1 space-y-1">
                <Label className="text-[11px] text-muted-foreground block font-medium">Select Year</Label>
                <Select value={selectedYear} onValueChange={setSelectedYear}>
                  <SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder="Year" /></SelectTrigger>
                  <SelectContent className="z-[170] max-h-56">
                    {YEARS.map((y) => (<SelectItem key={y} value={y} className="text-xs">{y}</SelectItem>))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {dateMode === "RANGE" && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground block font-medium">From Date</Label>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button type="button" variant="outline" className="w-full justify-start text-left font-medium h-9 text-xs bg-background hover:bg-muted/50 border-border/70 cursor-pointer">
                        <CalendarIcon className="mr-2 size-3.5 text-primary shrink-0" />
                        <span className="truncate">{format(dateRangeStartDate, "MMM d, yyyy")}</span>
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0 z-[170]" align="start">
                      <Calendar mode="single" selected={dateRangeStartDate} onSelect={(date) => date && setDateRangeStartDate(date)} />
                    </PopoverContent>
                  </Popover>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground block font-medium">To Date</Label>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button type="button" variant="outline" className="w-full justify-start text-left font-medium h-9 text-xs bg-background hover:bg-muted/50 border-border/70 cursor-pointer">
                        <CalendarIcon className="mr-2 size-3.5 text-primary shrink-0" />
                        <span className="truncate">{format(dateRangeEndDate, "MMM d, yyyy")}</span>
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0 z-[170]" align="start">
                      <Calendar mode="single" selected={dateRangeEndDate} onSelect={(date) => date && setDateRangeEndDate(date)} />
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
            )}
          </div>

          {/* Extra filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <Label className="text-xs font-semibold text-foreground">Encounter Category</Label>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder="All categories" /></SelectTrigger>
                <SelectContent className="z-[170]">
                  <SelectItem value="ALL" className="text-xs font-semibold">All Categories</SelectItem>
                  <SelectItem value="consultation" className="text-xs">EMR Consultations</SelectItem>
                  <SelectItem value="vaccination" className="text-xs">Anti-Rabies Vaccination</SelectItem>
                  <SelectItem value="spay-neuter" className="text-xs">Spay & Neuter (Kapon)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold text-foreground">Encounter Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent className="z-[170]">
                  <SelectItem value="ALL" className="text-xs font-semibold">All Statuses</SelectItem>
                  <SelectItem value="scheduled" className="text-xs">Scheduled</SelectItem>
                  <SelectItem value="waiting" className="text-xs">Waiting</SelectItem>
                  <SelectItem value="in-consultation" className="text-xs">In Consultation</SelectItem>
                  <SelectItem value="treatment" className="text-xs">Treatment</SelectItem>
                  <SelectItem value="completed" className="text-xs">Completed</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Preview */}
          <div className={cn(
            "p-3 rounded-xl border flex items-center justify-between gap-3 transition-all",
            filteredData.length > 0
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-300"
              : "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-300"
          )}>
            <div className="flex items-center gap-2 min-w-0">
              {filteredData.length > 0 ? <CheckCircle2 className="size-4 text-emerald-600 shrink-0" /> : <AlertCircle className="size-4 text-amber-600 shrink-0" />}
              <div className="min-w-0">
                <p className="text-xs font-bold leading-tight truncate">{filteredData.length} record{filteredData.length === 1 ? "" : "s"} in this report</p>
                <p className="text-[10.5px] opacity-80 leading-tight truncate mt-0.5">{filterSummary}</p>
              </div>
            </div>
            <Badge variant="outline" className={cn("text-[10px] font-mono shrink-0", filteredData.length > 0 ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40" : "bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40")}>
              {Math.round((filteredData.length / (data.length || 1)) * 100)}%
            </Badge>
          </div>

          {/* Quick summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { label: "Dogs", value: stats.dogs },
              { label: "Cats", value: stats.cats },
              { label: "Completed", value: stats.completed },
              { label: "Overdue", value: stats.overdue },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border border-border/60 bg-muted/20 px-2.5 py-2">
                <p className="text-[10px] text-muted-foreground font-medium leading-tight">{s.label}</p>
                <p className="text-base font-bold text-foreground leading-tight mt-0.5">{s.value}</p>
              </div>
            ))}
          </div>
          <p className="text-[10.5px] text-muted-foreground -mt-1">
            Includes service and status breakdown, plus barangay distribution, in the generated report.
          </p>

          {/* Include table option */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/20 px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-foreground">Include detailed encounter table</p>
              <p className="text-[10.5px] text-muted-foreground mt-0.5">Turn off for a shorter summary-only report (totals and breakdowns).</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={includeTable}
              onClick={() => setIncludeTable((v) => !v)}
              className={cn(
                "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer",
                includeTable ? "bg-primary border-primary" : "bg-muted border-border"
              )}
              title={includeTable ? "Detailed table included" : "Detailed table excluded"}
            >
              <span
                className={cn(
                  "inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform",
                  includeTable ? "translate-x-5" : "translate-x-1"
                )}
              />
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
