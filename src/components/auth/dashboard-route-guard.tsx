"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useUser } from "@clerk/nextjs";
import { useQuery } from "@tanstack/react-query";
import { getPublicSupabaseClient } from "@/lib/supabase/client";
import {
  fetchOnboardingProfile,
  hasOnboardingDataInDb,
  ONBOARDING_PROFILE_QUERY_KEY,
} from "@/lib/onboarding";
import { normalizeSyncVetRole } from "@/data/syncvet-users";
import { DashboardSkeleton } from "@/components/dashboard/dashboard-skeleton";

// Routes reserved exclusively for City Veterinary Office Staff (Admin, Veterinarian)
const STAFF_ONLY_ROUTES = [
  "/dashboard",
  "/announcements",
  "/vaccination-records",
  "/consultations",
  "/pet-registry",
  "/vaccine-inventory",
  "/field-operations",
  "/manage-users",
  "/users",
  "/owners",
  "/animal-control",
  "/barangay-analytics",
  "/certificates",
  "/audit-logs",
];

// Routes reserved for Pet Owners
const PET_OWNER_ROUTES = [
  "/pet-owner",
];

export function DashboardRouteGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || "";
  const { user, isLoaded } = useUser();
  const supabase = useMemo(() => getPublicSupabaseClient(), []);

  const {
    data: dbUser,
    isLoading: isDbLoading,
    refetch: refetchProfile,
  } = useQuery({
    queryKey: [ONBOARDING_PROFILE_QUERY_KEY, user?.id],
    queryFn: async () => {
      if (!user?.id) return null;
      return fetchOnboardingProfile(
        supabase,
        user.id,
        user.primaryEmailAddress?.emailAddress
      );
    },
    enabled: isLoaded && !!user?.id,
    retry: 1,
    retryDelay: 1000,
  });

  const metadata = user?.unsafeMetadata as {
    roleTitle?: string;
    accountType?: string;
  } | undefined;
  const userEmail = user?.primaryEmailAddress?.emailAddress?.toLowerCase();
  const isAdminEmail = userEmail === "dime.neil03@gmail.com";

  const userRole = normalizeSyncVetRole(
    dbUser?.role ||
    metadata?.roleTitle ||
    (isAdminEmail ? "Administrator" : metadata?.accountType === "pet_owner" ? "Pet Owner" : undefined)
  );

  const isStaff =
    isAdminEmail ||
    userRole === "Administrator" ||
    userRole === "Veterinarian";

  const isPetOwner = !isStaff && userRole === "Pet Owner";

  const isStaffRoute = STAFF_ONLY_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(route + "/")
  );
  const isPetOwnerRoute = PET_OWNER_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(route + "/")
  );

  // Redirect pet owners to onboarding only when no onboarding data exists in the
  // database. Staff (Admin/Vet) never need onboarding.
  const isProfileIncomplete =
    isLoaded &&
    !isDbLoading &&
    !isStaff &&
    isPetOwner &&
    !hasOnboardingDataInDb(dbUser);

  // 1. Pet Owner attempting to view municipal staff operations
  const isPetOwnerUnauthorized = isLoaded && !isDbLoading && isPetOwner && isStaffRoute;

  // 2. Staff attempting to view citizen portal
  const isStaffOnPetOwnerRoute = isLoaded && !isDbLoading && isStaff && isPetOwnerRoute;

  // 3. Non-admin attempting to access user management
  const isNonAdminOnManageUsers =
    isLoaded &&
    !isDbLoading &&
    pathname.startsWith("/manage-users") &&
    userRole !== "Administrator" &&
    !isAdminEmail;

  useEffect(() => {
    if (isProfileIncomplete) {
      router.replace("/onboarding");
    } else if (isPetOwnerUnauthorized) {
      router.replace("/pet-owner");
    } else if (isStaffOnPetOwnerRoute) {
      router.replace("/dashboard");
    } else if (isNonAdminOnManageUsers) {
      router.replace("/dashboard");
    }
  }, [isProfileIncomplete, isPetOwnerUnauthorized, isStaffOnPetOwnerRoute, isNonAdminOnManageUsers, router]);

  // Never let the full-page skeleton trap the user if auth or the profile
  // request hangs (e.g. a Supabase 504 that React Query keeps retrying).
  const isBlocking =
    !isLoaded ||
    isDbLoading ||
    isProfileIncomplete ||
    isPetOwnerUnauthorized ||
    isStaffOnPetOwnerRoute ||
    isNonAdminOnManageUsers;
  const [showResolutionError, setShowResolutionError] = useState(false);

  useEffect(() => {
    if (!isBlocking) {
      setShowResolutionError(false);
      return;
    }
    const timer = setTimeout(() => setShowResolutionError(true), 6000);
    return () => clearTimeout(timer);
  }, [isBlocking]);

  if (isBlocking && showResolutionError) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm font-semibold text-foreground">
          Taking longer than expected to load your account.
        </p>
        <p className="text-xs text-muted-foreground max-w-md">
          The profile service may be temporarily unavailable. Please retry or reload the page.
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setShowResolutionError(false);
              refetchProfile();
            }}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Reload page
          </button>
        </div>
      </div>
    );
  }

  // Show skeleton during auth/role resolution or while redirecting unauthorized user
  if (!isLoaded || isDbLoading) {
    return <DashboardSkeleton variant={isStaffRoute ? "admin" : "pet-owner"} />;
  }

  if (isProfileIncomplete) {
    return <DashboardSkeleton variant="pet-owner" />;
  }

  if (isPetOwnerUnauthorized) {
    return <DashboardSkeleton variant="pet-owner" />;
  }

  if (isStaffOnPetOwnerRoute || isNonAdminOnManageUsers) {
    return <DashboardSkeleton variant="admin" />;
  }

  return <>{children}</>;
}
