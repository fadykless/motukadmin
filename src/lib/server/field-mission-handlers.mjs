import {MissionError, missionStore} from "./field-missions.mjs";

const json = (value, status = 200) => Response.json(value, {status, headers: {"Cache-Control": "no-store"}});

export function assertMissionTestEnvironment(env) {
  const expected = {WHATSAPP_ADMIN_MISSIONS_TEST_ENABLED: "true", NEXT_PUBLIC_C2_EMULATOR_MODE: "true",
    GCLOUD_PROJECT: "demo-motuka-c2", GOOGLE_CLOUD_PROJECT: "demo-motuka-c2",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099", FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080"};
  if (!["test", "development"].includes(env.NODE_ENV)
    || Object.entries(expected).some(([name, value]) => env[name] !== value)
    || ["FIREBASE_SERVICE_ACCOUNT_JSON", "FIREBASE_SERVICE_ACCOUNT_KEY", "GOOGLE_APPLICATION_CREDENTIALS"].some(name => env[name]))
    throw new MissionError(503, "MISSION_TEST_DISABLED");
}

async function parseCommand(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new MissionError(400, "INVALID_BODY");
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024) {
        await reader.cancel();
        throw new MissionError(413, "BODY_LIMIT");
      }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  let input;
  try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new MissionError(400, "INVALID_BODY"); }
  const fields = input?.action === "assign" ? ["action", "expectedVersion", "agentUid"]
    : input?.action === "accept" ? ["action", "expectedVersion", "expectedAssignmentVersion"] : [];
  if (!fields.length || Object.keys(input).length !== fields.length || !fields.every(field => Object.hasOwn(input, field)))
    throw new MissionError(400, "INVALID_MISSION_COMMAND");
  return input;
}

export function createFieldMissionPatch({env = () => process.env, now = Date.now, open}) {
  return async (request, context) => {
    try {
      assertMissionTestEnvironment(env());
      const {id} = await context.params;
      const input = await parseCommand(request);
      const {db, actor, canAssignAccount} = await open(request, input.action);
      return json(await missionStore(db, {now, canAssignAccount})({...input, id}, actor));
    } catch (error) {
      if (error instanceof MissionError) return json({error: error.message}, error.status);
      if ([401, 403].includes(error?.status)) return json({error: "MISSION_ACCESS_DENIED"}, error.status);
      return json({error: "MISSION_FAILURE"}, 500);
    }
  };
}
