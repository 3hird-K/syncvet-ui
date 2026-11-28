"use client";

import { useEffect, useState } from "react";
import {
  TrendingDown,
  LineChart,
  AlertTriangle,
  RefreshCw,
  Calendar,
  Layers,
  Package,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  dataset?: Record<string, unknown> | null;
  accuracy?: Record<string, unknown> | null;
  forecasts: ForecastItem[];
  refreshedVia?: string;
}

export function InventoryForecastCard() {
  const [data, setData] = useState<ForecastPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<"monthly" | "yearly">("monthly");

  const fetchForecast = async (isUserTriggered = false) => {
    setLoading(true);
    let toastId: string | number | undefined;

    if (isUserTriggered) {
      toastId = toast.loading("Updating stock estimates with latest records...");
    }

    try {
      const res = isUserTriggered
        ? await fetch("/api/inventory/forecast", { method: "POST" })
        : await fetch("/api/inventory/forecast");

      if (res.ok) {
        const json = await res.json();
        setData(json);

        if (isUserTriggered) {
          toast.success("Stock Forecast Updated", {
            id: toastId,
            description: "Updated with latest clinic inventory and visit records.",
          });
        }
      } else {
        if (isUserTriggered) {
          toast.error("Could not update forecast", { id: toastId });
        }
      }
    } catch {
      if (isUserTriggered) {
        toast.error("Network error while updating forecast", { id: toastId });
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchForecast(false);
  }, []);

  if (!data || !data.forecasts || data.forecasts.length === 0) {
    return null;
  }

  const criticalItems = data.forecasts.filter((f) => f.urgency === "CRITICAL");
  const expiringItems = data.forecasts.filter((f) => f.isAtRiskOfExpiring);

  return (
    <Card className="border-indigo-500/20 bg-linear-to-br from-indigo-500/5 via-background to-muted/20 shadow-xs">
      <CardHeader className="px-6 py-4 pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="p-1 rounded-md bg-indigo-500/10 text-indigo-500">
                <LineChart className="size-4" />
              </span>
              <CardTitle className="text-base font-semibold tracking-tight text-foreground">
                Smart Stock & Demand Forecast
              </CardTitle>
              <Badge variant="outline" className="text-[11px] font-normal border-indigo-500/30 text-indigo-500 bg-indigo-500/10">
                Automated Estimates
              </Badge>
            </div>
            <CardDescription className="text-xs text-muted-foreground">
              Projects monthly and yearly medicine and vaccine needs from past clinic visits and tells you when to reorder before running out.
            </CardDescription>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* View Mode Toggle: Monthly vs Yearly */}
            <div className="flex items-center bg-muted/40 p-0.5 rounded-lg border border-border/60 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("monthly")}
                className={cn(
                  "px-2.5 py-1 rounded-md transition-all cursor-pointer flex items-center gap-1.5 text-xs",
                  viewMode === "monthly"
                    ? "bg-background text-foreground font-medium shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Calendar className="size-3 text-indigo-500" />
                Monthly Needs
              </button>
              <button
                type="button"
                onClick={() => setViewMode("yearly")}
                className={cn(
                  "px-2.5 py-1 rounded-md transition-all cursor-pointer flex items-center gap-1.5 text-xs",
                  viewMode === "yearly"
                    ? "bg-background text-foreground font-medium shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <LineChart className="size-3 text-indigo-500" />
                Yearly Outlook
              </button>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchForecast(true)}
              disabled={loading}
              className="h-8 text-xs cursor-pointer gap-1.5"
            >
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-6 pb-5 pt-1 space-y-4">
        {/* VIEW 1: MONTHLY NEEDS */}
        {viewMode === "monthly" ? (
          /* MONTHLY NEEDS */
          <div className="space-y-3">
            <div className="rounded-lg border bg-card/60 backdrop-blur-xs overflow-hidden">
              <div className="p-3 bg-muted/30 border-b flex items-center justify-between text-xs font-semibold text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Package className="size-3.5 text-indigo-500" />
                  Medicine / Vaccine Name
                </span>
                <span>Next 4 Months: Expected Usage & Order Recommendations</span>
              </div>

              <div className="divide-y divide-border/50">
                {data.forecasts.slice(0, 6).map((item) => (
                  <div key={item.itemId + item.name} className="p-3.5 hover:bg-muted/10 transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-xs text-foreground">
                          {item.name}
                        </span>
                        <Badge variant="outline" className="text-[10px] py-0 px-1.5 text-muted-foreground">
                          In Storage: {item.currentStock} {item.unit}
                        </Badge>
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        Monthly need: <strong className="text-foreground">~{item.predicted30DayDemand} {item.unit}</strong>
                      </span>
                    </div>

                    {/* Monthly Timeline Cards */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(item.monthlyProjections || []).map((m, idx) => {
                        const isSurge = m.multiplier > 1.5;
                        return (
                          <div
                            key={idx}
                            className={cn(
                              "p-2.5 rounded-md border text-xs flex flex-col justify-between",
                              isSurge
                                ? "border-amber-500/30 bg-amber-500/5 dark:bg-amber-950/20"
                                : "border-border/60 bg-muted/20"
                            )}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-[11px] text-foreground">{m.month}</span>
                              {isSurge && (
                                <Badge variant="outline" className="text-[9px] px-1 py-0 border-amber-500/40 text-amber-500 bg-amber-500/10">
                                  Peak Demand Season
                                </Badge>
                              )}
                            </div>

                            <div className="mt-2 space-y-0.5">
                              <div className="text-[11px] text-muted-foreground">
                                Expected Use: <strong className="text-foreground">{m.projectedDemand} {item.unit}</strong>
                              </div>
                              <div className="text-[10px] text-muted-foreground truncate" title={m.seasonFactor}>
                                {m.seasonFactor.replace("Surge (2.1x)", "Campaign Month")}
                              </div>
                            </div>

                            <div className="mt-2 pt-1.5 border-t border-border/40 text-[10px] flex items-center justify-between">
                              <span className="text-muted-foreground">Order Needed:</span>
                              <span className={m.suggestedProcurement > 0 ? "font-semibold text-indigo-500" : "text-emerald-500"}>
                                {m.suggestedProcurement > 0 ? `+${m.suggestedProcurement} ${item.unit}` : "Covered"}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* VIEW 2: YEARLY OUTLOOK */
          <div className="space-y-3">
            <div className="rounded-lg border bg-card/60 backdrop-blur-xs overflow-hidden">
              <div className="p-3 bg-muted/30 border-b flex items-center justify-between text-xs font-semibold text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <LineChart className="size-3.5 text-indigo-500" />
                  Medicine / Vaccine Name
                </span>
                <span>Next 12 Months: Expected Usage & Order Recommendations</span>
              </div>

              <div className="divide-y divide-border/50">
                {data.forecasts.slice(0, 6).map((item) => (
                  <div key={item.itemId + item.name} className="p-3.5 hover:bg-muted/10 transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-xs text-foreground">{item.name}</span>
                        <Badge variant="outline" className="text-[10px] py-0 px-1.5 text-muted-foreground">
                          In Storage: {item.currentStock} {item.unit}
                        </Badge>
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        Projected use: <strong className="text-foreground">{item.predicted30DayDemand} {item.unit} / month</strong>
                      </span>
                    </div>

                    {(item.yearlyProjections || []).length === 0 ? (
                      <div className="text-[11px] text-muted-foreground">
                        No yearly projection available. Run Refresh to regenerate.
                      </div>
                    ) : (
                      <div className="overflow-x-auto pb-1">
                        <div className="grid grid-cols-12 gap-2 min-w-[960px]">
                          {(item.yearlyProjections || []).map((m, idx) => {
                            const isSurge = m.multiplier > 1.5;
                            return (
                              <div
                                key={idx}
                                className={cn(
                                  "p-2 rounded-md border flex flex-col justify-between",
                                  isSurge
                                    ? "border-amber-500/30 bg-amber-500/5 dark:bg-amber-950/20"
                                    : "border-border/60 bg-muted/20"
                                )}
                              >
                                <div>
                                  <div className="font-semibold text-[10px] text-foreground truncate" title={m.month}>
                                    {m.month}
                                  </div>
                                  <div className="mt-1.5 text-[10px] text-muted-foreground">
                                    Use: <strong className="text-foreground">{m.projectedDemand}</strong>
                                  </div>
                                  <div className="text-[10px] text-muted-foreground truncate" title={m.seasonFactor}>
                                    {m.seasonFactor.replace("Surge (2.1x)", "Campaign")}
                                  </div>
                                </div>
                                <div className="mt-1.5 pt-1 border-t border-border/40">
                                  <span className={m.suggestedProcurement > 0 ? "font-semibold text-indigo-500" : "text-emerald-500"}>
                                    {m.suggestedProcurement > 0 ? `+${m.suggestedProcurement}` : "Covered"}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Forecast summary bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-4 flex-wrap">
            <span className="flex items-center gap-1.5">
              <Layers className="size-3.5 text-indigo-400" />
              Estimate Margin: <strong className="text-foreground">±{Math.round(data.metrics.mae || 1)} dose(s)</strong>
            </span>
            {criticalItems.length > 0 && (
              <span className="flex items-center gap-1 text-rose-500 font-medium">
                <AlertTriangle className="size-3.5" />
                {criticalItems.length} item(s) running low soon
              </span>
            )}
            {expiringItems.length > 0 && (
              <span className="flex items-center gap-1 text-amber-500 font-medium">
                <TrendingDown className="size-3.5" />
                {expiringItems.length} batch(es) at risk of expiring before use
              </span>
            )}
          </div>
          <span className="text-[11px]">
            Last updated: {new Date(data.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
