import "server-only";
import {cert,getApps,initializeApp} from "firebase-admin/app";
import {getAuth} from "firebase-admin/auth";
import {getFirestore} from "firebase-admin/firestore";

export function pilotAccess({projectId,account,databaseId}) {
  const name="motuka-field-missions-preview-"+projectId;
  const app=getApps().find(item=>item.name===name)
    ||initializeApp({projectId,credential:cert(account)},name);
  if(app.options.projectId!==projectId)throw Error("MISSION_PILOT_PROJECT_MISMATCH");
  return {auth:()=>getAuth(app),db:()=>databaseId?getFirestore(app,databaseId):getFirestore(app)};
}
