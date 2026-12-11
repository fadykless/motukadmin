import {assertQueueEnvironment,QueueError} from './whatsapp-queue-policy.mjs';
import {createFieldMissionReader} from './field-mission-read.mjs';
import {createFieldMissionAccess} from './field-mission-access.mjs';
import {createFieldMissionCursor} from './field-mission-cursor.mjs';
import {createFieldMissionHandlers} from './field-mission-handlers.mjs';
async function dispatch(method,request,context){
 try{
 assertQueueEnvironment();
 const secret=process.env.FIELD_MISSION_CURSOR_SECRET;
 if(!/^[a-f0-9]{64}$/i.test(secret||''))throw new QueueError(503,'MISSION_API_DISABLED');
 const {adminDb,requireStaff}=await import('./admin.js');
 const db=adminDb();
 if(db.projectId!=='demo-motuka-c2')throw new QueueError(503,'MISSION_API_DISABLED');
 const access=createFieldMissionAccess({db,requireStaff});
 const reader=createFieldMissionReader({db,authorizeScope:access.authorizeScope});
 const cursor=createFieldMissionCursor({secret});
 return await createFieldMissionHandlers({reader,authenticate:access.authenticate,...cursor})[method](request,context);
 }catch(error){
 const status=error instanceof QueueError&&error.status===503?503:500;
 return Response.json({error:status===503?'MISSION_API_DISABLED':'INTERNAL_ERROR'},{status,headers:{'Cache-Control':'no-store'}});
 }
}
export const fieldMissionHandlers={list:(request,context)=>dispatch('list',request,context),detail:(request,context)=>dispatch('detail',request,context)};
