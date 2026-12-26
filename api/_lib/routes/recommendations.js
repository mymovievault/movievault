import { areApprovedUsernames, createRecommendation, listRecommendations, recordAudit, respondToRecommendation } from "../database.js";
import { readSession } from "../session.js";
import { setCors } from "../cors.js";
import { rateLimit } from "../rate-limit.js";

export default async function recommendations(request, response) {
  setCors(response);
  if (request.method === "OPTIONS") return response.status(204).end();
  if (request.method !== "GET" && request.method !== "POST") return response.status(405).json({ error: "Method not allowed." });
  const retryAfter = rateLimit(request, "recommendations", 60, 60 * 1000);
  if (retryAfter) return response.status(429).json({ error: "Too many recommendation requests. Try again shortly.", retryAfter });
  try {
    const session = await readSession(request);
    if (!session) return response.status(401).json({ error: "Sign in to view recommendations." });
    if (request.method === "GET") return response.status(200).json(await listRecommendations(session.username));
    const { action, id, tmdbId, recipient, message } = request.body || {};
    if (action === "send") {
      if (typeof recipient !== "string" || !recipient || recipient.length > 50 || (typeof tmdbId !== "string" && typeof tmdbId !== "number")) {
        return response.status(400).json({ error: "Choose a title and a person to recommend it to." });
      }
      const note = typeof message === "string" ? message.trim().slice(0, 200) : "";
      if (!(await areApprovedUsernames([recipient], session.username))) return response.status(400).json({ error: "Choose an approved user." });
      const result = await createRecommendation(session.username, recipient, String(tmdbId), note);
      if (result.error === "not-owned") return response.status(404).json({ error: "You can only recommend titles in your library." });
      if (result.error === "already-has") return response.status(409).json({ error: `@${recipient} already has this title.` });
      await recordAudit(session.username, "movie_recommended", "recommendation", result.id);
      return response.status(201).json({ id: result.id });
    }
    if ((action === "accept" || action === "dismiss") && typeof id === "string" && id.length <= 100) {
      const handled = await respondToRecommendation(session.username, id, action);
      if (!handled) return response.status(404).json({ error: "Recommendation is no longer pending." });
      await recordAudit(session.username, `movie_recommendation_${action}`, "recommendation", id);
      return response.status(200).json({ status: action === "accept" ? "accepted" : "dismissed" });
    }
    return response.status(400).json({ error: "Unsupported recommendation action." });
  } catch (error) {
    console.error("recommendations route failed", error);
    return response.status(500).json({ error: "Could not process recommendation." });
  }
}
