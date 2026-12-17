"use client";

import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogClose } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Download, Calendar as CalendarIcon, FileText, CheckCircle2, AlertCircle, X, Printer } from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

export interface ReportColumn<T> {
  header: string;
  getValue: (row: T) => string | number | null | undefined;
}

export interface ReportFilterOption { label: string; value: string; }
export interface ReportFilterDef<T> {
  id: string;
  label: string;
  placeholder?: string;
  options: ReportFilterOption[];
  predicate: (item: T, selectedValue: string) => boolean;
}

export interface ReportSummaryCard<T> {
  label: string;
  getValue: (rows: T[]) => string | number;
}

interface TableReportDialogProps<T> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  data: T[];
  columns: ReportColumn<T>[];
  dateExtractor?: (item: T) => Date | string | null | undefined;
  customFilters?: ReportFilterDef<T>[];
  summaryCards?: ReportSummaryCard<T>[];
  filenamePrefix?: string;
  defaultDateMode?: "ALL" | "DAY" | "MONTH" | "YEAR" | "RANGE";
  groupBy?: {
    label: string;
    getKey: (row: T) => string;
  };
}

const MONTHS = [
  { value: "0", label: "January" }, { value: "1", label: "February" }, { value: "2", label: "March" },
  { value: "3", label: "April" }, { value: "4", label: "May" }, { value: "5", label: "June" },
  { value: "6", label: "July" }, { value: "7", label: "August" }, { value: "8", label: "September" },
  { value: "9", label: "October" }, { value: "10", label: "November" }, { value: "11", label: "December" },
];
const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 6 }, (_, i) => (CURRENT_YEAR - i).toString());

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function safeDate(raw: unknown) {
  if (!raw) return null;
  const d = raw instanceof Date ? raw : new Date(String(raw));
  return isNaN(d.getTime()) ? null : d;
}
function normalizeLabel(v: unknown) {
  const s = String(v ?? "").trim();
  return s || "Unspecified";
}

export function TableReportDialog<T>({
  open, onOpenChange, title, description = "Generate a practical printable report.", data, columns,
  dateExtractor, customFilters = [], summaryCards = [], filenamePrefix = "report", defaultDateMode = "ALL", groupBy,
}: TableReportDialogProps<T>) {
  const [dateMode, setDateMode] = useState<"ALL" | "DAY" | "MONTH" | "YEAR" | "RANGE">(defaultDateMode);
  const [selectedDayDate, setSelectedDayDate] = useState<Date>(new Date());
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth().toString());
  const [selectedYear, setSelectedYear] = useState(CURRENT_YEAR.toString());
  const [dateRangeStartDate, setDateRangeStartDate] = useState<Date>(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [dateRangeEndDate, setDateRangeEndDate] = useState<Date>(() => new Date());
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [includeTable, setIncludeTable] = useState(true);

  const selectedDayStr = useMemo(() => format(selectedDayDate, "yyyy-MM-dd"), [selectedDayDate]);
  const dateRangeStartStr = useMemo(() => format(dateRangeStartDate, "yyyy-MM-dd"), [dateRangeStartDate]);
  const dateRangeEndStr = useMemo(() => format(dateRangeEndDate, "yyyy-MM-dd"), [dateRangeEndDate]);

  const filteredData = useMemo(() => {
    return data.filter((item) => {
      if (dateExtractor && dateMode !== "ALL") {
        const itemDate = safeDate(dateExtractor(item));
        if (!itemDate) return false;
        if (dateMode === "DAY") {
          if (format(itemDate, "yyyy-MM-dd") !== selectedDayStr) return false;
        } else if (dateMode === "MONTH") {
          const m = parseInt(selectedMonth, 10); const y = parseInt(selectedYear, 10);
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
      for (const filterDef of customFilters) {
        const chosenVal = filterValues[filterDef.id];
        if (chosenVal && chosenVal !== "ALL" && !filterDef.predicate(item, chosenVal)) return false;
      }
      return true;
    });
  }, [data, dateExtractor, dateMode, selectedDayStr, selectedMonth, selectedYear, dateRangeStartStr, dateRangeEndStr, customFilters, filterValues]);

  const filterSummary = useMemo(() => {
    const parts: string[] = [];
    if (dateMode === "ALL") parts.push("All Time");
    else if (dateMode === "DAY") parts.push(`Day: ${format(selectedDayDate, "MMMM d, yyyy")}`);
    else if (dateMode === "MONTH") parts.push(`Month: ${MONTHS[parseInt(selectedMonth, 10)]?.label} ${selectedYear}`);
    else if (dateMode === "YEAR") parts.push(`Year: ${selectedYear}`);
    else if (dateMode === "RANGE") parts.push(`${format(dateRangeStartDate, "MMM d, yyyy")} to ${format(dateRangeEndDate, "MMM d, yyyy")}`);
    for (const filterDef of customFilters) {
      const val = filterValues[filterDef.id];
      if (val && val !== "ALL") {
        const opt = filterDef.options.find((o) => o.value === val);
        parts.push(`${filterDef.label}: ${opt?.label || val}`);
      }
    }
    return parts.join(" | ");
  }, [dateMode, selectedDayDate, selectedMonth, selectedYear, dateRangeStartDate, dateRangeEndDate, customFilters, filterValues]);

  const computedCards = useMemo(() => summaryCards.map((c) => ({ label: c.label, value: c.getValue(filteredData) })), [summaryCards, filteredData]);

  const buildReportHtml = () => {
    const generatedAt = format(new Date(), "MMMM d, yyyy h:mm a");
    const cards = [{ label: "Total Records", value: filteredData.length }, ...computedCards];

    const breakdowns = customFilters.map((f) => {
      const counts = new Map<string, number>();
      for (const opt of f.options) counts.set(opt.label, 0);
      for (const row of filteredData) {
        const match = f.options.find((o) => f.predicate(row, o.value));
        const label = match?.label || "Other / Unspecified";
        counts.set(label, (counts.get(label) || 0) + 1);
      }
      // remove zero "Other / Unspecified" noise
      const rows = Array.from(counts.entries()).map(([label, count]) => ({ label, count })).filter(r => !(r.label === "Other / Unspecified" && r.count === 0));
      return { label: f.label, rows };
    }).filter((b) => b.rows.length > 0);

    const groupMap = new Map<string, T[]>();
    if (groupBy) {
      for (const row of filteredData) {
        const key = normalizeLabel(groupBy.getKey(row));
        if (!groupMap.has(key)) groupMap.set(key, []);
        groupMap.get(key)!.push(row);
      }
    }
    const groups = Array.from(groupMap.entries()).map(([name, rows]) => ({ name, rows }))
      .sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));

    const summaryCardsHtml = `<div class="stats">${cards.map((c) => `<div class="stat"><div class="stat-label">${escapeHtml(c.label)}</div><div class="stat-value">${escapeHtml(c.value)}</div></div>`).join("")}</div>`;

    const simpleTable = (titleText: string, rows: { label: string; count: number }[]) => `
      <div class="panel"><h3>${escapeHtml(titleText)}</h3>
        <table class="compact"><thead><tr><th>Category</th><th class="right">Count</th></tr></thead>
        <tbody>${rows.map(r => `<tr><td>${escapeHtml(r.label)}</td><td class="right mono">${r.count}</td></tr>`).join("") || '<tr><td colspan="2" class="empty">No data</td></tr>'}</tbody></table>
      </div>`;

    const detailTable = (rows: T[]) => `
      <table><thead><tr><th>#</th>${columns.map(c => `<th>${escapeHtml(c.header)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((row, i) => `<tr><td>${i + 1}</td>${columns.map(c => `<td>${escapeHtml(c.getValue(row) ?? "-")}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${columns.length + 1}" class="empty">No records found for the selected filters.</td></tr>`}</tbody></table>`;

    const breakdownHtml = breakdowns.length ? `<div class="grid-2">${breakdowns.slice(0, 4).map(b => simpleTable(`Breakdown by ${b.label}`, b.rows)).join("")}</div>` : "";

    const groupedHtml = groupBy ? `
      <div class="panel" style="margin-top:10px;"><h3>${escapeHtml(groupBy.label)} Summary</h3>
        <table class="compact"><thead><tr><th>${escapeHtml(groupBy.label)}</th><th class="right">Count</th></tr></thead>
        <tbody>${groups.map(g => `<tr><td>${escapeHtml(g.name)}</td><td class="right mono">${g.rows.length}</td></tr>`).join("") || '<tr><td colspan="2" class="empty">No data</td></tr>'}</tbody></table>
      </div>
      ${includeTable ? groups.map(g => `<div class="section-title">${escapeHtml(groupBy.label)}: ${escapeHtml(g.name)} <span class="muted" style="font-weight:500;">(${g.rows.length} record${g.rows.length === 1 ? "" : "s"})</span></div>${detailTable(g.rows)}`).join("") : ""}
    ` : (includeTable ? `<div class="section-title">Detailed Records</div>${detailTable(filteredData)}` : "");

    return `<!doctype html><html><head><meta charset="utf-8"/><title>${escapeHtml(title)}</title>
      <style>
        @page{size:A4 landscape;margin:14mm;}*{box-sizing:border-box;}body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;font-size:11px;line-height:1.35;}
        .header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #1f4b2c;padding-bottom:10px;margin-bottom:12px;gap:16px;}
        .brand{font-size:11px;color:#1f4b2c;font-weight:700;text-transform:uppercase;letter-spacing:.04em;}.title{font-size:20px;font-weight:800;margin:4px 0 2px;color:#14291a;}.subtitle{color:#444;font-size:11px;}
        .meta{text-align:right;font-size:10px;color:#444;}.meta strong{color:#111;}
        .stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:10px 0 14px;}
        .stat{border:1px solid #d7ddd9;border-radius:8px;padding:8px 10px;background:#fafcfb;}.stat-label{font-size:9px;color:#555;text-transform:uppercase;letter-spacing:.03em;font-weight:700;}.stat-value{font-size:20px;font-weight:800;color:#1f4b2c;margin-top:2px;line-height:1.1;}
        .section-title{font-size:12px;font-weight:800;color:#1f4b2c;margin:14px 0 6px;padding-bottom:4px;border-bottom:1px solid #d7ddd9;}
        table{width:100%;border-collapse:collapse;font-size:9.5px;}th,td{border:1px solid #d7ddd9;padding:5px 6px;vertical-align:top;text-align:left;}th{background:#eef5f0;color:#1f3b29;font-weight:700;font-size:9px;text-transform:uppercase;letter-spacing:.02em;}tr:nth-child(even) td{background:#fbfdfc;}
        .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:9px;}.muted{color:#666;font-size:9px;}.right{text-align:right;}.empty{text-align:center;color:#666;padding:16px;font-style:italic;}
        .grid-2{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:8px;}.panel{border:1px solid #d7ddd9;border-radius:8px;padding:10px;background:#fff;}.panel h3{margin:0 0 8px;font-size:11px;color:#1f4b2c;}table.compact th,table.compact td{padding:5px 8px;}
        .footer{margin-top:18px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:24px;font-size:10px;}.sig{margin-top:28px;border-top:1px solid #333;padding-top:4px;}.sig-label{font-weight:700;}.sig-sub{color:#555;font-size:9px;margin-top:2px;}.note{margin-top:10px;font-size:9px;color:#666;}
        @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact;}}
      </style></head><body>
      <div class="header"><div><div class="brand">Republic of the Philippines &bull; Cagayan de Oro City</div><div class="brand">City Veterinary Office</div><div class="title">${escapeHtml(title)}</div><div class="subtitle">SyncVet CVO Report</div></div>
      <div class="meta"><div><strong>Period / Filter:</strong> ${escapeHtml(filterSummary)}</div><div><strong>Generated:</strong> ${escapeHtml(generatedAt)}</div><div><strong>Total Records:</strong> ${filteredData.length}</div></div></div>
      ${summaryCardsHtml}
      ${breakdownHtml}
      ${groupedHtml}
      <div class="note">This is a system-generated report from SyncVet CVO. Records shown are based on the selected filters at the time of generation.</div>
      <div class="footer"><div><div class="sig"><div class="sig-label">Prepared by</div><div class="sig-sub">Name / Signature / Date</div></div></div><div><div class="sig"><div class="sig-label">Reviewed by</div><div class="sig-sub">Name / Signature / Date</div></div></div><div><div class="sig"><div class="sig-label">Noted by</div><div class="sig-sub">City Veterinarian / Authorized Officer</div></div></div></div>
      </body></html>`;
  };

  const handlePrintReport = () => {
    const html = buildReportHtml();
    const win = window.open("", "_blank");
    if (!win) {
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob); const link = document.createElement("a");
      link.href = url; link.download = `${filenamePrefix}-${format(new Date(), "yyyy-MM-dd")}.html`;
      document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url); return;
    }
    win.document.open(); win.document.write(html); win.document.close();
    win.onload = () => { win.focus(); win.print(); };
    setTimeout(() => { try { win.focus(); win.print(); } catch { /* ignore */ } }, 400);
  };

  const handleDownloadWord = () => {
    const html = buildReportHtml();
    const styleMatch = html.match(/<style>[\s\S]*?<\/style>/i);
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const styles = styleMatch ? styleMatch[0] : "";
    const body = bodyMatch ? bodyMatch[1] : html;
    const wordHtml = `<!doctype html><html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset="utf-8">${styles}</head><body>${body}</body></html>`;
    const blob = new Blob(["\ufeff", wordHtml], { type: "application/msword" });
    const url = URL.createObjectURL(blob); const link = document.createElement("a");
    link.href = url; link.download = `${filenamePrefix}-${format(new Date(), "yyyy-MM-dd")}.doc`;
    document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="w-[95vw] sm:max-w-[760px] md:max-w-[900px] lg:max-w-[980px] rounded-2xl bg-card border-border p-5 sm:p-6 shadow-2xl overflow-y-auto max-h-[90vh] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        <DialogHeader className="space-y-0 pb-3 border-b border-border/60 !pr-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-primary font-bold min-w-0">
              <FileText className="size-5 shrink-0" />
              <DialogTitle className="text-base sm:text-lg font-bold text-foreground truncate">{title}</DialogTitle>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button type="button" variant="ghost" size="icon" onClick={handleDownloadWord} disabled={filteredData.length === 0}
                className={cn("size-8 rounded-full border border-border/60 transition-all shadow-xs cursor-pointer", filteredData.length === 0 ? "opacity-40 cursor-not-allowed" : "bg-muted/40 text-foreground hover:bg-muted hover:scale-105 active:scale-95")}
                title="Download Word report (.doc)" aria-label="Download Word report"><Download className="size-4" /></Button>
              <Button type="button" variant="ghost" size="icon" onClick={handlePrintReport} disabled={filteredData.length === 0}
                className={cn("size-8 rounded-full border border-border/60 transition-all shadow-xs cursor-pointer", filteredData.length === 0 ? "opacity-40 cursor-not-allowed" : "bg-primary/10 text-primary hover:bg-primary hover:text-primary-foreground hover:scale-105 active:scale-95")}
                title="Print / Save as PDF" aria-label="Print or save as PDF"><Printer className="size-4" /></Button>
              <DialogClose asChild>
                <Button type="button" variant="ghost" size="icon" className="size-8 rounded-full border border-border/60 hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer transition-all hover:scale-105 active:scale-95" title="Close" aria-label="Close"><X className="size-4" /></Button>
              </DialogClose>
            </div>
          </div>
          <DialogDescription className="text-xs text-muted-foreground leading-snug pt-1">{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-3 text-xs">
          {dateExtractor && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-bold text-foreground flex items-center gap-1.5"><CalendarIcon className="size-3.5 text-primary" /><span>Reporting Period</span></Label>
                <Badge variant="outline" className="text-[10px] font-mono px-1.5 py-0 font-semibold">{dateMode}</Badge>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {([["ALL","All"],["DAY","Day"],["MONTH","Month"],["YEAR","Year"],["RANGE","Range"]] as const).map(([value,label]) => (
                  <button key={value} type="button" onClick={() => setDateMode(value)} className={cn("h-8 rounded-lg text-xs font-semibold transition-all border cursor-pointer", dateMode === value ? "bg-primary text-primary-foreground border-primary shadow-xs font-bold" : "bg-background text-muted-foreground hover:bg-muted border-border/70 hover:text-foreground")}>{label}</button>
                ))}
              </div>
              {dateMode === "DAY" && (
                <div className="pt-1 space-y-1"><Label className="text-[11px] text-muted-foreground block font-medium">Select Specific Date</Label>
                  <Popover><PopoverTrigger asChild><Button type="button" variant="outline" className="w-full justify-start text-left font-medium h-9 text-xs bg-background hover:bg-muted/50 border-border/70 cursor-pointer"><CalendarIcon className="mr-2 size-3.5 text-primary shrink-0" /><span>{format(selectedDayDate, "EEEE, MMMM d, yyyy")}</span></Button></PopoverTrigger>
                  <PopoverContent className="w-auto p-0 z-[170]" align="start"><Calendar mode="single" selected={selectedDayDate} onSelect={(date) => date && setSelectedDayDate(date)} /></PopoverContent></Popover>
                </div>
              )}
              {dateMode === "MONTH" && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div className="space-y-1"><Label className="text-[11px] text-muted-foreground block font-medium">Month</Label>
                    <Select value={selectedMonth} onValueChange={setSelectedMonth}><SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder="Month" /></SelectTrigger><SelectContent className="z-[170] max-h-56">{MONTHS.map((m) => (<SelectItem key={m.value} value={m.value} className="text-xs">{m.label}</SelectItem>))}</SelectContent></Select>
                  </div>
                  <div className="space-y-1"><Label className="text-[11px] text-muted-foreground block font-medium">Year</Label>
                    <Select value={selectedYear} onValueChange={setSelectedYear}><SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder="Year" /></SelectTrigger><SelectContent className="z-[170] max-h-56">{YEARS.map((y) => (<SelectItem key={y} value={y} className="text-xs">{y}</SelectItem>))}</SelectContent></Select>
                  </div>
                </div>
              )}
              {dateMode === "YEAR" && (
                <div className="pt-1 space-y-1"><Label className="text-[11px] text-muted-foreground block font-medium">Select Year</Label>
                  <Select value={selectedYear} onValueChange={setSelectedYear}><SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder="Year" /></SelectTrigger><SelectContent className="z-[170] max-h-56">{YEARS.map((y) => (<SelectItem key={y} value={y} className="text-xs">{y}</SelectItem>))}</SelectContent></Select>
                </div>
              )}
              {dateMode === "RANGE" && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div className="space-y-1"><Label className="text-[11px] text-muted-foreground block font-medium">From Date</Label>
                    <Popover><PopoverTrigger asChild><Button type="button" variant="outline" className="w-full justify-start text-left font-medium h-9 text-xs bg-background hover:bg-muted/50 border-border/70 cursor-pointer"><CalendarIcon className="mr-2 size-3.5 text-primary shrink-0" /><span className="truncate">{format(dateRangeStartDate, "MMM d, yyyy")}</span></Button></PopoverTrigger><PopoverContent className="w-auto p-0 z-[170]" align="start"><Calendar mode="single" selected={dateRangeStartDate} onSelect={(date) => date && setDateRangeStartDate(date)} /></PopoverContent></Popover>
                  </div>
                  <div className="space-y-1"><Label className="text-[11px] text-muted-foreground block font-medium">To Date</Label>
                    <Popover><PopoverTrigger asChild><Button type="button" variant="outline" className="w-full justify-start text-left font-medium h-9 text-xs bg-background hover:bg-muted/50 border-border/70 cursor-pointer"><CalendarIcon className="mr-2 size-3.5 text-primary shrink-0" /><span className="truncate">{format(dateRangeEndDate, "MMM d, yyyy")}</span></Button></PopoverTrigger><PopoverContent className="w-auto p-0 z-[170]" align="start"><Calendar mode="single" selected={dateRangeEndDate} onSelect={(date) => date && setDateRangeEndDate(date)} /></PopoverContent></Popover>
                  </div>
                </div>
              )}
            </div>
          )}

          {customFilters.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {customFilters.map((filter) => {
                const currentVal = filterValues[filter.id] || "ALL";
                return (
                  <div key={filter.id} className="space-y-1">
                    <Label className="text-xs font-semibold text-foreground">{filter.label}</Label>
                    <Select value={currentVal} onValueChange={(val) => setFilterValues((prev) => ({ ...prev, [filter.id]: val }))}>
                      <SelectTrigger className="h-9 text-xs bg-background"><SelectValue placeholder={filter.placeholder || `All ${filter.label}`} /></SelectTrigger>
                      <SelectContent className="z-[170] max-h-56">
                        <SelectItem value="ALL" className="text-xs font-semibold">All {filter.label}</SelectItem>
                        {filter.options.map((opt) => (<SelectItem key={opt.value} value={opt.value} className="text-xs">{opt.label}</SelectItem>))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
          )}

          <div className={cn("p-3 rounded-xl border flex items-center justify-between gap-3 transition-all", filteredData.length > 0 ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-300" : "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-300")}>
            <div className="flex items-center gap-2 min-w-0">
              {filteredData.length > 0 ? <CheckCircle2 className="size-4 text-emerald-600 shrink-0" /> : <AlertCircle className="size-4 text-amber-600 shrink-0" />}
              <div className="min-w-0">
                <p className="text-xs font-bold leading-tight truncate">{filteredData.length} record{filteredData.length === 1 ? "" : "s"} in this report</p>
                <p className="text-[10.5px] opacity-80 leading-tight truncate mt-0.5">{filterSummary}</p>
              </div>
            </div>
            <Badge variant="outline" className="text-[10px] font-mono shrink-0">of {data.length}</Badge>
          </div>

          {computedCards.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {computedCards.slice(0, 4).map((s) => (
                <div key={s.label} className="rounded-lg border border-border/60 bg-muted/20 px-2.5 py-2">
                  <p className="text-[10px] text-muted-foreground font-medium leading-tight">{s.label}</p>
                  <p className="text-base font-bold text-foreground leading-tight mt-0.5">{s.value}</p>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/20 px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-foreground">Include detailed record table</p>
              <p className="text-[10.5px] text-muted-foreground mt-0.5">Turn off for a shorter summary-only report.</p>
            </div>
            <button type="button" role="switch" aria-checked={includeTable} onClick={() => setIncludeTable((v) => !v)}
              className={cn("relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer", includeTable ? "bg-primary border-primary" : "bg-muted border-border")}
              title={includeTable ? "Detailed table included" : "Detailed table excluded"}>
              <span className={cn("inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform", includeTable ? "translate-x-5" : "translate-x-1")} />
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
