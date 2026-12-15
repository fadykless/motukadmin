import {createFieldMissionPatch} from "@/lib/server/field-mission-handlers.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const PATCH = createFieldMissionPatch({open: async (request, action, pilot) => {
  const {adminAuth, adminDb, requireStaff} = await import("@/lib/server/admin.js");
  const access = pilot ? (await import("@/lib/server/field-mission-preview.js")).pilotAccess(pilot)
    : {auth: adminAuth, db: adminDb};
  const actor = await requireStaff(request, action === "assign" ? ["admin", "manager"] : ["field_agent"], access);
  return {
    actor, db: access.db(),
    canAssignAccount: async uid => {
      try { return !(await access.auth().getUser(uid)).disabled; }
      catch (error) {
        if (error.code === "auth/user-not-found") return false;
        throw error;
      }
    }
  };
}});
