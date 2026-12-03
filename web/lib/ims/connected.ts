import type { ImsSession } from "./api";

/**
 * True when at least one other tool is licensed for this business profile and can be connected to IMS. The server only
 * lists licensed tools in `session.sources` / `session.catalogs`, so an empty pair means there is nothing to connect and
 * the cross-tool screens (Connected Tools, "Import from BOS") stay hidden.
 */
export const hasConnectedTools = (session: Pick<ImsSession, "sources" | "catalogs">): boolean =>
  (session.sources?.length ?? 0) + (session.catalogs?.length ?? 0) > 0;
