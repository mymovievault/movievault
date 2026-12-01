import { setCors } from "../cors.js";
import { rateLimit } from "../rate-limit.js";

// Searches and trending move faster than titles, seasons and credits.
export function cacheControlFor(path) {
  if (/^\/(search|trending|discover)\//.test(path)) return "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";
  return "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
}

export default async function tmdb(request, response) {
  setCors(response);
  if (request.method === "OPTIONS") return response.status(204).end();
  const retryAfter = rateLimit(request, "tmdb", 60, 60 * 1000);
  if (retryAfter) return response.status(429).json({ error: "TMDB request limit reached. Try again shortly.", retryAfter });
  if (request.method !== "GET") return response.status(405).json({ error: "Method not allowed" });
  try {
    const path = String(request.query?.path || "");
    if (!/^\/(search|movie|tv|person|discover|genre|trending)\//.test(path)) return response.status(400).json({ error: "Unsupported TMDB path" });
    const token = process.env.TMDB_READ_TOKEN;
    if (!token) return response.status(503).json({ error: "TMDB is not configured." });
    const upstream = await fetch(`https://api.themoviedb.org/3${path}`, { headers: { Authorization: `Bearer ${token}`, accept: "application/json" } });
    const body = await upstream.json();
    // TMDB data is the same for everyone, so let Vercel's CDN and the browser reuse it.
    if (upstream.ok) response.setHeader("Cache-Control", cacheControlFor(path));
    return response.status(upstream.status).json(body);
  } catch (error) {
    return response.status(500).json({ error: error.message });
  }
}
