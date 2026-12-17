"use client";

import { BosApp } from "./BosApp";

/** "Business Operating System" JBT tool (`/tools/bos`). The same app also runs full-screen at `/bos`. */
export default function BosTool() {
  return <BosApp mode="tool" />;
}
