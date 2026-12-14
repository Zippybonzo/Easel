"use client";

import type { ChatDirectory, ChatMessage } from "@/lib/chat/types";
import { createContext, useContext } from "react";

/**
 * What the room on screen offers the activities in it: a way to put a message the activity just
 * created (a challenge, a rematch) into the conversation straight away, so it shows even when
 * the room has no live connection and nothing is polling.
 */
export type ActivityHost = {
  roomId: string;
  /** Whether you may start or join things here (you can post). */
  canPlay: boolean;
  onStarted: (res: { message: ChatMessage } & Partial<ChatDirectory>) => void;
};

const Context = createContext<ActivityHost | null>(null);
export const ActivityHostProvider = Context.Provider;
export const useActivityHost = () => useContext(Context);
