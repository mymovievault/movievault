import lists from "./_lib/routes/lists.js";
import invitations from "./_lib/routes/invitations.js";
import metadata from "./_lib/routes/metadata.js";
import movies from "./_lib/routes/movies.js";
import recommendations from "./_lib/routes/recommendations.js";
import tmdb from "./_lib/routes/tmdb.js";
import upcoming from "./_lib/routes/upcoming.js";
import { routeKey } from "./_lib/route-key.js";

const routes = new Map([
  ["lists", lists],
  ["invitations", invitations],
  ["metadata", metadata],
  ["movies", movies],
  ["recommendations", recommendations],
  ["tmdb", tmdb],
  ["upcoming", upcoming],
]);

export default function dispatch(request, response) {
  const handler = routes.get(routeKey(request, "/api/"));
  if (!handler) return response.status(404).json({ error: "API route not found." });
  return handler(request, response);
}