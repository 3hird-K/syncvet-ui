"use client";

import { useEffect, useMemo, useState } from "react";
import { LineChart, RefreshCw, Search, AlertTriangle } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TablePagination } from "@/components/dashboard/table-pagination";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface MonthlyProjection {
  month: string;
  projectedDemand: number;
  seasonFactor: string;
  multiplier: number;
  projectedEndStock: number;
  suggestedProcurement: number;
}

interface ForecastItem {
  itemId: string;
  name: string;
  category: string;
  currentStock: number;
  unit: string;
  minimumStock: number;
  predictedDailyDemand: number;
  predicted30DayDemand: number;
  daysUntilStockout: number;
  recommendedReorder: number;
  expirationDate: string;
  daysToExpiration?: number;
  isAtRiskOfExpiring?: boolean;
  urgency: "HEALTHY" | "WARNING" | "CRITICAL";
  monthlyProjections?: MonthlyProjection[];
  yearlyProjections?: MonthlyProjection[];
}

interface ForecastPayload {
  model: string;
  generatedAt: string;
  metrics: {
    mae: number;
    rmse?: number;
    r2Score: number | null;
  };
  dataset?: { period_start?: string; period_end?: string; source?: string; barangay_count?: number } | null;
  accuracy?: Record<string, unknown> | null;
  forecasts: ForecastItem[];
  refreshedVia?: string;
}

export function InventoryForecastCard() {
  const [data, setData] = useState<ForecastPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const fetchForecast = async (isUserTriggered = false) => {
    setLoading(true);
    let toastId: string | number | undefined;
    if (isUserTriggered) {
      toastId = toast.loading("Updating barangay demand forecast...");
    }
    try {
      const res = isUserTriggered
        ? await fetch("/api/inventory/forecast", { method: "POST" })
        : await fetch("/api/inventory/forecast");
      if (res.ok) {
        const json = await res.json();
        setData(json);
        if (isUserTriggered) {
          toast.success("Forecast Updated", {
            id: toastId,
            description: "Updated using the latest real barangay vaccination data.",
          });
        }
      } else if (isUserTriggered) {
        toast.error("Could not update forecast", { id: toastId });
      }
    } catch {
      if (isUserTriggered) toast.error("Network error while updating forecast", { id: toastId });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchForecast(false);
  }, []);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (data?.forecasts || []).filter(
      (f) => !q || f.name.toLowerCase().includes(q) || (f.category || "").toLowerCase().includes(q)
    );
    return list;
  }, [data, search]);

  useEffect(() => { setPage(1); }, [search, pageSize]);

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

  if (!data || !data.forecasts || data.forecasts.length === 0) {
    return null;
  }

  const criticalCount = data.forecasts.filter((f) => f.urgency === "CRITICAL").length;

  return (
    <Card className="border-indigo-500/20 bg-linear-to-br from-indigo-500/5 via-background to-muted/20 shadow-xs">
      <CardHeader className="px-6 py-4 pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="p-1 rounded-md bg-indigo-500/10 text-indigo-500">
                <LineChart className="size-4" />
              </span>
              <CardTitle className="text-base font-semibold tracking-tight text-foreground">
                Barangay Vaccine Demand Forecast
              </CardTitle>
              <Badge variant="outline" className="text-[11px] font-normal border-indigo-500/30 text-indigo-500 bg-indigo-500/10">
                Real Data (2024–2026)
              </Badge>
            </div>
            <CardDescription className="text-xs text-muted-foreground">
              Per-barangay projected anti-rabies vaccine dose demand based on real CDO rabies vaccination records (2024–2026).
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchForecast(true)}
            disabled={loading}
            className="h-8 text-xs cursor-pointer gap-1.5 shrink-0"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </CardHeader>

      <CardContent className="px-6 pb-4 pt-1 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search barangay..."
              className="h-9 pl-8 text-xs bg-background"
            />
          </div>
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap">
            <span>{data.forecasts.length} barangay(s)</span>
            {criticalCount > 0 && (
              <span className="flex items-center gap-1 text-rose-500 font-medium">
                <AlertTriangle className="size-3.5" />
                {criticalCount} high-demand
              </span>
            )}
            <span>MAE (citywide): ±{Math.round(data.metrics.mae || 0)} doses</span>
          </div>
        </div>

        <div className="rounded-md border border-border/60 overflow-hidden bg-background/50">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableHead className="text-[11px] font-semibold">Barangay</TableHead>
                  <TableHead className="text-[11px] font-semibold text-right">Latest Actual</TableHead>
                  <TableHead className="text-[11px] font-semibold text-right">Recent Avg / Mo</TableHead>
                  <TableHead className="text-[11px] font-semibold text-right">Projected Next Mo</TableHead>
                  <TableHead className="text-[11px] font-semibold text-right">Projected 3-Mo Avg</TableHead>
                  <TableHead className="text-[11px] font-semibold">Next 3 Months</TableHead>
                  <TableHead className="text-[11px] font-semibold">Priority</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedRows.map((item) => {
                  const next3 = (item.monthlyProjections || []).slice(0, 3);
                  const nextMonth = next3[0];
                  const priorityLabel = item.urgency === "CRITICAL" ? "High demand" : item.urgency === "WARNING" ? "Moderate" : "Low";
                  const priorityClass =
                    item.urgency === "CRITICAL"
                      ? "text-rose-600 bg-rose-500/10 border-rose-500/30"
                      : item.urgency === "WARNING"
                      ? "text-amber-600 bg-amber-500/10 border-amber-500/30"
                      : "text-emerald-600 bg-emerald-500/10 border-emerald-500/30";
                  return (
                    <TableRow key={item.itemId + item.name} className="hover:bg-muted/20">
                      <TableCell className="text-xs font-medium text-foreground">
                        <div className="flex items-center gap-2">
                          <span className="truncate max-w-[240px]" title={item.name}>{item.name}</span>
                          {item.category === "Citywide" && (
                            <Badge variant="outline" className="text-[9px] px-1 py-0">Citywide</Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-right tabular-nums">{item.currentStock || 0}</TableCell>
                      <TableCell className="text-xs text-right tabular-nums">{item.minimumStock || 0}</TableCell>
                      <TableCell className="text-xs text-right tabular-nums font-medium">{nextMonth?.projectedDemand ?? 0}</TableCell>
                      <TableCell className="text-xs text-right tabular-nums font-medium">{item.predicted30DayDemand || 0}</TableCell>
                      <TableCell className="text-[11px] text-muted-foreground whitespace-nowrap">
                        {next3.map((m) => `${m.month.split(" ")[0]}: ${m.projectedDemand}`).join(" · ") || "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn("text-[10px] px-1.5 py-0", priorityClass)}>
                          {priorityLabel}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {pagedRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="py-10 text-center text-xs text-muted-foreground">
                      No barangay matches "{search}".
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <TablePagination
            page={safePage}
            totalPages={totalPages}
            pageSize={pageSize}
            totalItems={rows.length}
            itemLabel="barangays"
            onPageChange={setPage}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>Source: CDO Rabies Vaccination Report (2024–2026, real data). Model: {data.model}.</span>
          <span>Last updated: {new Date(data.generatedAt).toLocaleString()}</span>
        </div>
      </CardContent>
    </Card>
  );
}
