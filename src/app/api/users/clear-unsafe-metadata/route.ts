import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { createClerkClient } from "@clerk/backend";
import { getPublicSupabaseClient } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

const STAFF_ROLES = ["Administrator", "Veterinarian"];

/**
 * Clears a promoted pet owner's Clerk unsafeMetadata (phone, address,
 * emergency contact, pets, onboarding answers, etc.). Only administrators
 * can call it, and only for users whose database role is now staff.
 */
export async function POST(req: Request) {
  try {
    const { userId: adminId } = await auth();
    if (!adminId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabase = getPublicSupabaseClient();

    const { data: adminRecord } = await supabase
      .from("users")
      .select("role")
      .eq("id", adminId)
      .maybeSingle();

    if (adminRecord?.role !== "Administrator") {
      return NextResponse.json(
        { error: "Forbidden: Only CVO Administrators can clear user metadata." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    const targetUserId = body?.targetUserId;

    if (!targetUserId || typeof targetUserId !== "string") {
      return NextResponse.json({ error: "Missing or invalid targetUserId" }, { status: 400 });
    }

    const { data: targetUser } = await supabase
      .from("users")
      .select("role")
      .eq("id", targetUserId)
      .maybeSingle();

    if (!targetUser) {
      return NextResponse.json({ error: "Target user not found" }, { status: 404 });
    }

    if (!STAFF_ROLES.includes(targetUser.role)) {
      return NextResponse.json(
        { error: "Metadata is only cleared for Administrator or Veterinarian accounts." },
        { status: 400 }
      );
    }

    const secretKey = process.env.CLERK_SECRET_KEY;
    if (!secretKey) {
      return NextResponse.json({ error: "Clerk secret key is not configured" }, { status: 500 });
    }

    // replaceUserMetadata uses replace semantics, so {} actually clears every
    // key. updateUserMetadata would only merge and leave owner data behind.
    const clerk = createClerkClient({ secretKey });
    await clerk.users.replaceUserMetadata(targetUserId, { unsafeMetadata: {} });

    return NextResponse.json({ success: true, userId: targetUserId });
  } catch (err: unknown) {
    console.error("Error in /api/users/clear-unsafe-metadata:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal Server Error" },
      { status: 500 }
    );
  }
}
