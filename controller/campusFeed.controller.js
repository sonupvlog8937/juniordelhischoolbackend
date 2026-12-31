const mongoose = require("mongoose");
const CampusFeed = require("../model/campusFeed.model");
const Event = require("../model/event.model");
const Communication = require("../model/communication.model");
const Class = require("../model/class.model");
const Teacher = require("../model/role/teacher.model");
const HumanResource = require("../model/humanResource.model");
const Student = require("../model/role/student.model");
const formidable = require("formidable");
const { uploadToCloudinary } = require("../utils/cloudinaryUpload");

const schoolId = (req) => req.user?.schoolId || req.user?.school;
const authorName = (req) => req.user?.name || req.user?.username || "Campus member";

const resolveAuthorName = async (req) => {
  const jwtName = String(req.user?.name || "").trim();
  if (jwtName) return jwtName;
  const userId = req.user?.id || req.user?._id;
  if (userId && mongoose.Types.ObjectId.isValid(userId)) {
    const [hrDoc, teacherDoc] = await Promise.all([
      HumanResource.findById(userId).select("data").lean().catch(() => null),
      Teacher.findById(userId).select("name").lean().catch(() => null),
    ]);
    if (hrDoc?.data) {
      const d = hrDoc.data;
      const full = [d.firstName, d.lastName].filter(Boolean).join(" ").trim();
      const candidate = String(d.fullName || d.staffName || d.name || full || "").trim();
      if (candidate) return candidate;
    }
    if (teacherDoc?.name) return String(teacherDoc.name).trim();
  }
  return authorName(req);
};

const resolveTargetClasses = async (school, visibility = "school", rawClassIds = []) => {
  if (visibility !== "class") {
    return {
      visibility: ["school", "staff"].includes(visibility) ? visibility : "school",
      targetClassIds: [],
      targetClassNames: [],
    };
  }
  const ids = Array.isArray(rawClassIds) ? rawClassIds : [];
  const validIds = [...new Set(ids.map((id) => String(id || "").trim()).filter((id) => mongoose.Types.ObjectId.isValid(id)))];
  if (validIds.length === 0) {
    return { error: "Please select at least one grade for specific-grade posts." };
  }
  const docs = await Class.find({ school, _id: { $in: validIds } })
    .select("_id class_text class_num")
    .sort({ class_num: 1, class_text: 1 })
    .lean();
  if (docs.length === 0) {
    return { error: "Please select at least one valid grade." };
  }
  return {
    visibility: "class",
    targetClassIds: docs.map((c) => c._id),
    targetClassNames: docs.map((c) => String(c.class_text || c.class_num || "Class").trim()),
  };
};

const toTags = (content, tags) => {
  const explicit = Array.isArray(tags) ? tags : [];
  const hashtags = String(content).match(/#[a-z0-9_]+/gi) || [];
  return [...new Set([...explicit, ...hashtags].map((tag) => String(tag).replace(/^#/, "").toLowerCase()).filter(Boolean))];
};

module.exports = {
  uploadMedia: async (req, res) => {
    try {
      const form = new formidable.IncomingForm({ multiples: false, keepExtensions: true, maxFileSize: 50 * 1024 * 1024 });
      const { files } = await new Promise((resolve, reject) => {
        form.parse(req, (error, fields, uploadedFiles) => {
          if (error) reject(error);
          else resolve({ files: uploadedFiles });
        });
      });
      const file = files?.asset || files?.image;
      const asset = Array.isArray(file) ? file[0] : file;
      if (!asset?.filepath) return res.status(400).json({ success: false, message: "Please select a file" });
      const mimeType = String(asset.mimetype || "").toLowerCase();
      const documentTypes = new Set([
        "application/pdf",
        "text/plain",
        "text/csv",
        "application/msword",
        "application/vnd.ms-excel",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ]);
      const type = mimeType.startsWith("image/")
        ? "image"
        : mimeType.startsWith("video/")
          ? "video"
          : documentTypes.has(mimeType)
            ? "document"
            : null;
      if (!type) {
        return res.status(400).json({ success: false, message: "Unsupported file type" });
      }

      const resourceType = type === "document" ? "raw" : type;
      const url = await uploadToCloudinary(asset.filepath, "campus-feed", resourceType);
      return res.status(201).json({
        success: true,
        data: { url, type, fileName: asset.originalFilename || "", mimeType },
        message: "File uploaded",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to upload photo", error: error.message });
    }
  },

  getFeed: async (req, res) => {
    try {
      const { postType, authorId, myPosts } = req.query;
      const gradeId = req.query.gradeId || req.query.classId || "";
      const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);
      const school = mongoose.Types.ObjectId.isValid(schoolId(req))
        ? new mongoose.Types.ObjectId(schoolId(req))
        : null;
      if (!school) return res.status(401).json({ success: false, message: "Invalid school context." });
      const query = { school };
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      if (String(req.user.role || "").toUpperCase() === "STUDENT") {
        let studentClassId = req.user.classId || null;
        if (!studentClassId && mongoose.Types.ObjectId.isValid(req.user.id)) {
          const studentDoc = await Student.findById(req.user.id).select("student_class").lean().catch(() => null);
          studentClassId = studentDoc?.student_class || null;
        }
        query.$or = studentClassId && mongoose.Types.ObjectId.isValid(studentClassId)
          ? [
              { visibility: "school" },
              { visibility: "class", targetClassIds: new mongoose.Types.ObjectId(studentClassId) },
            ]
          : [{ visibility: "school" }];
      } else if (gradeId === "everyone") {
        query.visibility = "school";
      } else if (gradeId && mongoose.Types.ObjectId.isValid(gradeId)) {
        query.visibility = "class";
        query.targetClassIds = new mongoose.Types.ObjectId(gradeId);
      }

      if (postType) {
        if (!["general", "event", "announcement", "poll"].includes(postType)) {
          return res.status(400).json({ success: false, message: "Invalid post type." });
        }
        query.postType = postType;
      }
      if (myPosts === "true") {
        query.authorId = req.user.id;
      } else if (authorId) {
        if (!mongoose.Types.ObjectId.isValid(authorId)) {
          return res.status(400).json({ success: false, message: "Invalid author." });
        }
        query.authorId = authorId;
      }

      const [posts, total, trendingRows, contributors, people, upcomingEvents, communicationEvents, classDocs] = await Promise.all([
        CampusFeed.find(query)
          .sort({ isPinned: -1, createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .populate("eventRef", "title date location category")
          .lean(),
        CampusFeed.countDocuments(query),
        CampusFeed.aggregate([
          { $match: { school } },
          { $unwind: "$tags" },
          { $group: { _id: "$tags", count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
          { $limit: 5 },
        ]),
        CampusFeed.aggregate([
          { $match: { school } },
          { $sort: { createdAt: -1 } },
          {
            $group: {
              _id: "$authorId",
              name: { $first: "$authorName" },
              posts: { $sum: 1 },
              likes: { $sum: { $size: { $ifNull: ["$likes", []] } } },
            },
          },
          { $sort: { posts: -1, likes: -1, name: 1 } },
          { $limit: 5 },
          { $project: { _id: 0, authorId: "$_id", name: 1, posts: 1, likes: 1 } },
        ]),
        CampusFeed.aggregate([
          { $match: { school } },
          { $sort: { createdAt: -1 } },
          {
            $group: {
              _id: "$authorId",
              name: { $first: "$authorName" },
              role: { $first: "$authorRole" },
            },
          },
          { $sort: { name: 1 } },
          { $project: { _id: 0, authorId: "$_id", name: 1, role: 1 } },
        ]),
        Event.find({
          school,
          status: { $nin: ["cancelled", "Cancelled"] },
          date: { $gte: today },
        }).sort({ date: 1 }).limit(5).lean(),
        Communication.find({
          school,
          resource: "events",
        }).sort({ createdAt: -1 }).lean(),
        Class.find({ school, active: { $ne: false } })
          .select("_id class_text class_num")
          .sort({ class_num: 1, class_text: 1 })
          .lean(),
      ]);

      const classes = classDocs.map((c) => ({
        _id: String(c._id),
        name: String(c.class_text || c.class_num || "Class").trim(),
        class_num: c.class_num,
      }));

      const normalizedCommunicationEvents = communicationEvents
        .map((record) => {
          const data = record.data || {};
          const dateText = String(data.fromDate || "").trim();
          if (!dateText) return null;
          const date = new Date(`${dateText}T00:00:00.000Z`);
          if (Number.isNaN(date.getTime()) || date < today) return null;
          if ((data.status || record.status || "Active") !== "Active") return null;
          return {
            _id: String(record._id),
            title: data.eventName || "School Event",
            date,
            location: data.location || "",
            category: "other",
          };
        })
        .filter(Boolean);

      const mergedUpcomingEvents = [
        ...upcomingEvents,
        ...normalizedCommunicationEvents,
      ]
        .filter((event, index, list) =>
          list.findIndex((item) =>
            String(item._id) === String(event._id)
            || (String(item.title) === String(event.title) && new Date(item.date).getTime() === new Date(event.date).getTime())
          ) === index
        )
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        .slice(0, 5);

      const currentUserId = String(req.user.id);
      const normalizedPosts = posts.map((post) => ({
        ...post,
        viewerLiked: (post.likes || []).some((id) => String(id) === currentUserId),
        likeCount: (post.likes || []).length,
      }));

      return res.json({
        success: true,
        data: {
          posts: normalizedPosts,
          trending: trendingRows.map((item) => ({ tag: item._id, count: item.count })),
          contributors,
          people,
          classes,
          upcomingEvents: mergedUpcomingEvents,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        },
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load campus feed", error: error.message });
    }
  },

  createPost: async (req, res) => {
    try {
      const { content, tags, visibility = "school", targetClassIds = [], postType = "general", media, eventRef, poll } = req.body;
      if (!content || !String(content).trim()) return res.status(400).json({ success: false, message: "Post content is required" });

      const targetResult = await resolveTargetClasses(schoolId(req), visibility, targetClassIds);
      if (targetResult.error) {
        return res.status(400).json({ success: false, message: targetResult.error });
      }

      let pollData;
      if (postType === "poll") {
        const opts = Array.isArray(poll?.options) ? poll.options.map((o) => ({ text: String(o?.text || "").trim(), votes: [] })).filter((o) => o.text) : [];
        if (opts.length < 2) return res.status(400).json({ success: false, message: "Poll needs at least 2 options" });
        pollData = { question: String(poll?.question || content).trim().slice(0, 300), options: opts.slice(0, 6), allowMultiple: Boolean(poll?.allowMultiple), endsAt: poll?.endsAt ? new Date(poll.endsAt) : null };
      }

      const resolvedName = await resolveAuthorName(req);

      const postData = {
        school: schoolId(req),
        authorId: req.user.id,
        authorName: resolvedName,
        authorUsername: req.user?.username || req.user?.email || "",
        authorRole: req.user.role || "Student",
        content: String(content).trim(),
        tags: toTags(content, tags),
        visibility: targetResult.visibility,
        targetClassIds: targetResult.targetClassIds,
        targetClassNames: targetResult.targetClassNames,
        postType,
        media: media || [],
        eventRef: eventRef || undefined,
        poll: pollData || undefined
      };

      const post = await CampusFeed.create(postData);
      const populatedPost = await CampusFeed.findById(post._id).populate("eventRef", "title date location category").lean();

      res.status(201).json({ success: true, data: populatedPost, message: "Post published" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to publish post", error: error.message });
    }
  },

  toggleLike: async (req, res) => {
    try {
      const post = await CampusFeed.findOne({ _id: req.params.id, school: schoolId(req) });
      if (!post) return res.status(404).json({ success: false, message: "Post not found" });
      const index = post.likes.findIndex((id) => String(id) === String(req.user.id));
      if (index >= 0) post.likes.splice(index, 1); else post.likes.push(req.user.id);
      await post.save();
      res.json({ success: true, data: { liked: index < 0, likes: post.likes.length } });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update like", error: error.message });
    }
  },

  addComment: async (req, res) => {
    try {
      if (!req.body.text || !String(req.body.text).trim()) return res.status(400).json({ success: false, message: "Comment is required" });
      const resolvedName = await resolveAuthorName(req);
      const post = await CampusFeed.findOneAndUpdate({ _id: req.params.id, school: schoolId(req) }, { $push: { comments: { authorId: req.user.id, authorName: resolvedName, text: String(req.body.text).trim() } } }, { new: true });
      if (!post) return res.status(404).json({ success: false, message: "Post not found" });
      res.status(201).json({ success: true, data: post.comments[post.comments.length - 1] });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to add comment", error: error.message });
    }
  },

  updatePost: async (req, res) => {
    try {
      const post = await CampusFeed.findOne({ _id: req.params.id, school: schoolId(req) });
      if (!post) return res.status(404).json({ success: false, message: "Post not found" });
      const isAdmin = ["SCHOOL", "VICEADMIN", "VICE_ADMIN"].includes(req.user.role);
      if (String(post.authorId) !== String(req.user.id) && !isAdmin)
        return res.status(403).json({ success: false, message: "Only the author or admin can edit" });
      const { content, tags, media, visibility, targetClassIds } = req.body || {};
      if (content !== undefined) {
        if (!String(content).trim()) return res.status(400).json({ success: false, message: "Content cannot be empty" });
        post.content = String(content).trim();
        post.tags = toTags(post.content, tags);
      }
      if (media !== undefined) post.media = media;
      if (visibility !== undefined || targetClassIds !== undefined) {
        const nextVisibility = visibility !== undefined ? visibility : post.visibility;
        const nextClassIds = targetClassIds !== undefined ? targetClassIds : post.targetClassIds;
        const targetResult = await resolveTargetClasses(schoolId(req), nextVisibility, nextClassIds);
        if (targetResult.error) {
          return res.status(400).json({ success: false, message: targetResult.error });
        }
        post.visibility = targetResult.visibility;
        post.targetClassIds = targetResult.targetClassIds;
        post.targetClassNames = targetResult.targetClassNames;
      }
      await post.save();
      const populated = await CampusFeed.findById(post._id).populate("eventRef", "title date location category").lean();
      res.json({ success: true, data: populated, message: "Post updated" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update post", error: error.message });
    }
  },

  votePoll: async (req, res) => {
    try {
      const post = await CampusFeed.findOne({ _id: req.params.id, school: schoolId(req) });
      if (!post || post.postType !== "poll" || !post.poll) return res.status(404).json({ success: false, message: "Poll not found" });
      if (post.poll.endsAt && new Date(post.poll.endsAt) < new Date()) return res.status(400).json({ success: false, message: "This poll has ended" });
      const idx = Number(req.body?.optionIndex);
      const option = post.poll.options[idx];
      if (!option) return res.status(400).json({ success: false, message: "Invalid option" });
      const uid = String(req.user.id);
      const alreadyVoted = post.poll.options.some((o) => (o.votes || []).some((v) => String(v) === uid));
      if (alreadyVoted && !post.poll.allowMultiple)
        return res.status(400).json({ success: false, message: "You have already voted in this poll" });
      const voteIdx = option.votes.findIndex((v) => String(v) === uid);
      if (voteIdx >= 0) option.votes.splice(voteIdx, 1);
      else option.votes.push(req.user.id);
      await post.save();
      res.json({ success: true, data: post.poll, message: "Vote recorded" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to vote", error: error.message });
    }
  },

  togglePin: async (req, res) => {
    try {
      if (!["SCHOOL", "VICEADMIN", "VICE_ADMIN"].includes(req.user.role))
        return res.status(403).json({ success: false, message: "Only admin can pin posts" });
      const post = await CampusFeed.findOne({ _id: req.params.id, school: schoolId(req) });
      if (!post) return res.status(404).json({ success: false, message: "Post not found" });
      post.isPinned = !post.isPinned;
      await post.save();
      res.json({ success: true, data: { isPinned: post.isPinned } });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to pin post", error: error.message });
    }
  },

  removeComment: async (req, res) => {
    try {
      const post = await CampusFeed.findOne({ _id: req.params.id, school: schoolId(req) });
      if (!post) return res.status(404).json({ success: false, message: "Post not found" });
      const isAdmin = ["SCHOOL", "VICEADMIN", "VICE_ADMIN"].includes(req.user.role);
      const comment = post.comments.id(req.params.commentId);
      if (!comment) return res.status(404).json({ success: false, message: "Comment not found" });
      const canDelete = String(comment.authorId) === String(req.user.id) || String(post.authorId) === String(req.user.id) || isAdmin;
      if (!canDelete) return res.status(403).json({ success: false, message: "Not allowed to delete this comment" });
      comment.deleteOne();
      await post.save();
      res.json({ success: true, data: { comments: post.comments.length } });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to delete comment", error: error.message });
    }
  },

  removePost: async (req, res) => {
    try {
      const isAdmin = ["SCHOOL", "VICEADMIN", "VICE_ADMIN"].includes(req.user.role);
      const filter = { _id: req.params.id, school: schoolId(req) };
      if (!isAdmin) filter.authorId = req.user.id;
      const post = await CampusFeed.findOneAndDelete(filter);
      if (!post) return res.status(404).json({ success: false, message: "Post not found or not owned by you" });
      res.json({ success: true, data: req.params.id });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to remove post", error: error.message });
    }
  },
};