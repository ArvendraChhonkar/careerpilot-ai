export function createProfilesController({ service }) {
  return Object.freeze({
    get: async (req, res) => {
      const profile = await service.get(req.user.id);
      res.status(200).json({ success: true, data: profile });
    },

    save: async (req, res) => {
      const profile = await service.save(req.user.id, req.body);
      res.status(200).json({ success: true, data: profile });
    },

    completion: async (req, res) => {
      const completion = await service.completion(req.user.id);
      res.status(200).json({ success: true, data: completion });
    },
  });
}
