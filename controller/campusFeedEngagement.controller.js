const CampusFeed = require("../model/campusFeed.model");
const School = require("../model/role/school.model");
const Teacher = require("../model/role/teacher.model");
const Student = require("../model/role/student.model");
const Parent = require("../model/role/parent.model");
const ViceAdmin = require("../model/role/viceAdmin.model");
const Receptionist = require("../model/role/receptionist.model");
const Accountant = require("../model/role/accountant.model");
const Librarian = require("../model/role/librarian.model");
const HumanResource = require("../model/humanResource.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const AUDIENCE_LABELS = {
  school: "School (All)",
  staff: "Staff",
  class: "Class",
};

function parseDateRange(startDate, endDate) {
  const today = new Date().toISOString().slice(0, 10);
  const defaultStart = new Date(`${today}T00:00:00.000Z`);
  defaultStart.setUTCDate(defaultStart.getUTCDate() - 29);
  const startDateStr = startDate || defaultStart.toISOString().slice(0, 10);
  const endDateStr = endDate || today;
  const parseDay = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
      ? date
      : null;
  };
  const from = parseDay(startDateStr);
  const endDay = parseDay(endDateStr);

  if (!from || !endDay) {
    const error = new Error("Please provide valid start and end dates");
    error.statusCode = 400;
    throw error;
  }
  if (from > endDay) {
    const error = new Error("Start date must be on or before end date");
    error.statusCode = 400;
    throw error;
  }

  const to = new Date(endDay);
  to.setUTCHours(23, 59, 59, 999);

  return {
    from,
    to,
    startDateStr,
    endDateStr,
  };
}

function escapeCsv(val) {
  if (val === null || val === undefined) return "";
  let str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function computeEngagementData(school, startDate, endDate) {
  const { from, to, startDateStr, endDateStr } = parseDateRange(startDate, endDate);

  const posts = await CampusFeed.find({
    school,
    createdAt: { $gte: from, $lte: to },
  })
    .sort({ createdAt: -1 })
    .lean();

  const authorIds = [...new Set(posts.map((p) => String(p.authorId)).filter(Boolean))];
  const [schools, teachers, students, parents, viceAdmins, receptionists, accountants, librarians, staff] = await Promise.all([
    authorIds.length ? School.find({ _id: { $in: authorIds } }).select("_id email owner_name school_name").lean() : [],
    authorIds.length ? Teacher.find({ _id: { $in: authorIds }, school }).select("_id email name").lean() : [],
    authorIds.length ? Student.find({ _id: { $in: authorIds }, school }).select("_id email name roll_number").lean() : [],
    authorIds.length ? Parent.find({ _id: { $in: authorIds }, school }).select("_id email name").lean() : [],
    authorIds.length ? ViceAdmin.find({ _id: { $in: authorIds }, school }).select("_id email name").lean() : [],
    authorIds.length ? Receptionist.find({ _id: { $in: authorIds }, school }).select("_id email name").lean() : [],
    authorIds.length ? Accountant.find({ _id: { $in: authorIds }, school }).select("_id email name").lean() : [],
    authorIds.length ? Librarian.find({ _id: { $in: authorIds }, school }).select("_id email name").lean() : [],
    authorIds.length ? HumanResource.find({
      _id: { $in: authorIds },
      school,
      resource: { $in: ["add-staff", "manage-staff"] },
    }).select("_id data").lean() : [],
  ]);

  const userMap = new Map();
  for (const s of schools) {
    userMap.set(String(s._id), { username: s.email || "school", name: s.owner_name || s.school_name || "" });
  }
  for (const t of teachers) {
    userMap.set(String(t._id), { username: t.email || "teacher", name: t.name || "" });
  }
  for (const st of students) {
    userMap.set(String(st._id), { username: st.email || st.roll_number || "student", name: st.name || "" });
  }
  for (const user of [...parents, ...viceAdmins, ...receptionists, ...accountants, ...librarians]) {
    userMap.set(String(user._id), { username: user.email || "", name: user.name || "" });
  }
  for (const record of staff) {
    const user = record.data || {};
    userMap.set(String(record._id), {
      username: user.username || user.email || "",
      name: user.name || user.fullName || "",
    });
  }

  let totalLikes = 0;
  let totalComments = 0;
  const activeUserIds = new Set();
  const contributorMap = new Map();
  const audienceMap = new Map();
  const roleMap = new Map();
  const dailyMap = new Map();

  for (const post of posts) {
    const likesCount = Array.isArray(post.likes) ? post.likes.length : 0;
    const commentsArr = Array.isArray(post.comments) ? post.comments : [];
    const commentsCount = commentsArr.length;

    totalLikes += likesCount;
    totalComments += commentsCount;

    const authorKey = String(post.authorId || "");
    if (authorKey) activeUserIds.add(authorKey);

    if (Array.isArray(post.likes)) {
      for (const uid of post.likes) {
        if (uid) activeUserIds.add(String(uid));
      }
    }
    for (const c of commentsArr) {
      if (c?.authorId) activeUserIds.add(String(c.authorId));
    }

    const userMeta = userMap.get(authorKey) || {};
    const displayName = userMeta.name || post.authorName || "Campus member";
    const username = post.authorUsername || userMeta.username || "-";
    const role = post.authorRole || "User";

    // Contributor Activity
    if (!contributorMap.has(authorKey)) {
      contributorMap.set(authorKey, {
        authorId: authorKey,
        username,
        name: displayName,
        role,
        posts: 0,
        likesRecd: 0,
        commentsRecd: 0,
        engagement: 0,
        lastPost: post.createdAt,
      });
    }
    const contrib = contributorMap.get(authorKey);
    contrib.posts += 1;
    contrib.likesRecd += likesCount;
    contrib.commentsRecd += commentsCount;
    contrib.engagement = contrib.likesRecd + contrib.commentsRecd;
    if (post.createdAt && new Date(post.createdAt) > new Date(contrib.lastPost)) {
      contrib.lastPost = post.createdAt;
    }

    // Posts by Grade / Audience
    const rawAudience = String(post.visibility || "school").toLowerCase();
    const audienceLabel = AUDIENCE_LABELS[rawAudience] || post.visibility || "School";
    audienceMap.set(audienceLabel, (audienceMap.get(audienceLabel) || 0) + 1);

    // Posts by Role
    roleMap.set(role, (roleMap.get(role) || 0) + 1);

    // Daily Trend
    const dateKey = post.createdAt ? new Date(post.createdAt).toISOString().split("T")[0] : "";
    if (dateKey) {
      if (!dailyMap.has(dateKey)) {
        dailyMap.set(dateKey, { date: dateKey, posts: 0, likes: 0, comments: 0 });
      }
      const day = dailyMap.get(dateKey);
      day.posts += 1;
      day.likes += likesCount;
      day.comments += commentsCount;
    }
  }

  const totalPosts = posts.length;
  const engagementPerPost = totalPosts > 0 ? Number(((totalLikes + totalComments) / totalPosts).toFixed(2)) : 0;

  return {
    range: { startDate: startDateStr, endDate: endDateStr },
    summary: {
      posts: totalPosts,
      likes: totalLikes,
      comments: totalComments,
      activeUsers: activeUserIds.size,
      contributors: contributorMap.size,
      engagementPerPost,
    },
    contributorActivity: Array.from(contributorMap.values()).sort((a, b) => b.posts - a.posts),
    postsByAudience: Array.from(audienceMap.entries())
      .map(([audience, count]) => ({ audience, posts: count }))
      .sort((a, b) => b.posts - a.posts),
    postsByRole: Array.from(roleMap.entries())
      .map(([role, count]) => ({ role, posts: count }))
      .sort((a, b) => b.posts - a.posts),
    dailyTrend: Array.from(dailyMap.values()).sort((a, b) => b.date.localeCompare(a.date)),
  };
}

module.exports = {
  getEngagement: async (req, res) => {
    try {
      const school = schoolId(req);
      const { startDate = "", endDate = "" } = req.query || {};
      const data = await computeEngagementData(school, startDate, endDate);
      return res.json({ success: true, data });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: "Unable to load campus feed engagement",
        error: error.message,
      });
    }
  },

  exportCsv: async (req, res) => {
    try {
      const school = schoolId(req);
      const { startDate = "", endDate = "" } = req.query || {};
      const data = await computeEngagementData(school, startDate, endDate);

      const lines = [];
      lines.push("Campus Feed — Engagement & Usage");
      lines.push(`Date Range,${escapeCsv(data.range.startDate)} to ${escapeCsv(data.range.endDate)}`);
      lines.push("");
      lines.push("Summary");
      lines.push("Posts,Likes,Comments,Active Users,Contributors,Engagement / Post");
      lines.push(
        [
          data.summary.posts,
          data.summary.likes,
          data.summary.comments,
          data.summary.activeUsers,
          data.summary.contributors,
          data.summary.engagementPerPost,
        ].join(",")
      );
      lines.push("");
      lines.push("Contributor Activity");
      lines.push("Username,Name,Role,Posts,Likes Recd,Comments Recd,Engagement,Last Post");
      for (const c of data.contributorActivity) {
        lines.push(
          [
            c.username,
            c.name,
            c.role,
            c.posts,
            c.likesRecd,
            c.commentsRecd,
            c.engagement,
            c.lastPost ? new Date(c.lastPost).toISOString().split("T")[0] : "",
          ]
            .map(escapeCsv)
            .join(",")
        );
      }
      lines.push("");
      lines.push("Posts by Grade / Audience");
      lines.push("Grade / Audience,Posts");
      for (const row of data.postsByAudience) {
        lines.push([row.audience, row.posts].map(escapeCsv).join(","));
      }
      lines.push("");
      lines.push("Posts by Role");
      lines.push("Role,Posts");
      for (const row of data.postsByRole) {
        lines.push([row.role, row.posts].map(escapeCsv).join(","));
      }
      lines.push("");
      lines.push("Daily Trend");
      lines.push("Date,Posts,Likes,Comments");
      for (const d of data.dailyTrend) {
        lines.push([d.date, d.posts, d.likes, d.comments].map(escapeCsv).join(","));
      }

      const fileName = `campus-feed-engagement-${data.range.startDate}-to-${data.range.endDate}.csv`;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      return res.send(`\uFEFF${lines.join("\r\n")}`);
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: "Unable to export campus feed engagement",
        error: error.message,
      });
    }
  },
};
