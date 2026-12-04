// Express 5 forwards rejected promises from handlers automatically, but an
// explicit wrapper keeps intent obvious and works identically on 4.x-style
// handlers written by future contributors.
export function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}
