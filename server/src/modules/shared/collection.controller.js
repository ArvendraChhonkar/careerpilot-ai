// Standard REST controller for an owned collection. A module supplies either
// an HTTP status for create (201) or its own overrides; nothing here reads a
// user id from the request, so ownership can only come from req.user.
export function createCollectionController({ repository, resourceName = 'Resource', notFoundOnSingleton = false }) {
  return Object.freeze({
    list: async (req, res) => {
      const data = await repository.list(req.user.id, req.listWhere?.({ query: req.query, user: req.user }) ?? {});
      res.status(200).json({ success: true, data });
    },

    get: async (req, res) => {
      const data = await repository.findById(req.user.id, req.params.id);
      res.status(200).json({ success: true, data });
    },

    create: async (req, res) => {
      const data = await repository.create(req.user.id, req.body);
      res.status(201).json({ success: true, data });
    },

    update: async (req, res) => {
      const data = await repository.update(req.user.id, req.params.id, req.body);
      res.status(200).json({ success: true, data });
    },

    remove: async (req, res) => {
      await repository.remove(req.user.id, req.params.id);
      res.status(204).end();
    },

    // Exposed for tests and logging only.
    resourceName,
    notFoundOnSingleton,
  });
}
