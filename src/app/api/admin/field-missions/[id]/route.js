import {createFieldMissionPatch} from "@/lib/server/field-mission-handlers.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const PATCH = createFieldMissionPatch({open: async (request, action) => {
  const {adminAuth, adminDb, requireStaff} = await import("@/lib/server/admin.js");
  const actor = await requireStaff(request, action === "assign" ? ["admin", "manager"] : ["field_agent"]);
  return {
    actor, db: adminDb(),
    canAssignAccount: async uid => {
      try { return !(await adminAuth().getUser(uid)).disabled; }
      catch (error) {
        if (error.code === "auth/user-not-found") return false;
        throw error;
      }
    }
  };
}});
