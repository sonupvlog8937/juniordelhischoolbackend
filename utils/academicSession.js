// Computes the current academic session string (April–March).
// e.g. if month >= April use "YYYY-YYYY+1", else "YYYY-1-YYYY".
function getAcademicSession(date = new Date()) {
  const resolvedDate =
    date instanceof Date && !Number.isNaN(date.getTime())
      ? date
      : new Date();
  const year = resolvedDate.getFullYear();
  const month = resolvedDate.getMonth(); // 0-indexed; April = 3
  return month >= 3 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

// Picks the active current session string from MasterConfiguration session docs.
function pickCurrentSessionFromConfigs(configured = []) {
  const currentDoc =
    configured.find((c) =>
      Boolean(
        c.data?.isCurrentSession ||
          c.data?.isDefault ||
          c.data?.current ||
          c.data?.default ||
          c.data?.isCurrent
      )
    ) || configured[0];
  const configuredName = String(
    currentDoc?.name || currentDoc?.data?.session || currentDoc?.data?.name || ""
  ).trim();
  return configuredName || getAcademicSession();
}

async function resolveSchoolCurrentSession(school, MasterConfigurationModel) {
  const configured = await MasterConfigurationModel.find({
    school,
    module: "session",
    active: { $ne: false },
  })
    .sort({ createdAt: -1 })
    .lean();
  return pickCurrentSessionFromConfigs(configured);
}

module.exports = {
  getAcademicSession,
  pickCurrentSessionFromConfigs,
  resolveSchoolCurrentSession,
};
