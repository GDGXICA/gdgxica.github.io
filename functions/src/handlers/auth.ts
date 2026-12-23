import { Request, Response } from "express";
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { AuthenticatedRequest } from "../middleware/auth";
import { commitWithAuditLog } from "../utils/audit";

export async function register(req: Request, res: Response) {
  try {
    const { user } = req as AuthenticatedRequest;
    const db = admin.firestore();
    const userRef = db.collection("users").doc(user.uid);
    const userDoc = await userRef.get();
    const identity = {
      uid: user.uid,
      email: user.email || "",
      displayName: user.displayName || "",
      photoURL: user.photoURL || "",
    };

    if (userDoc.exists) {
      await userRef.update({
        ...identity,
        lastLoginAt: FieldValue.serverTimestamp(),
      });
      res.json({ success: true, data: { ...userDoc.data(), ...identity } });
      return;
    }

    const newUser = {
      ...identity,
      role: "member",
      status: "active",
      grants: [],
      revocations: [],
      createdAt: FieldValue.serverTimestamp(),
      lastLoginAt: FieldValue.serverTimestamp(),
    };

    const batch = db.batch();
    batch.set(userRef, newUser);
    await commitWithAuditLog(
      batch,
      {
        action: "user.register",
        performedBy: user.uid,
        targetId: user.uid,
        targetType: "user",
        details: { role: "member", email: user.email || "" },
      },
      req
    );

    res.status(201).json({ success: true, data: newUser });
  } catch {
    res.status(500).json({ success: false, error: "Registration failed" });
  }
}
