const Event = require("../model/event.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school;
const userId = (req) => req.user?.id;
const userName = (req) => req.user?.name || req.user?.username || "User";

module.exports = {
  // Get all events
  getEvents: async (req, res) => {
    try {
      const { status, category, startDate, endDate } = req.query;
      const query = { school: schoolId(req) };
      
      if (status) query.status = status;
      if (category) query.category = category;
      if (startDate || endDate) {
        query.date = {};
        if (startDate) query.date.$gte = new Date(startDate);
        if (endDate) query.date.$lte = new Date(endDate);
      }

      const events = await Event.find(query).sort({ date: 1 }).lean();
      res.json({ success: true, data: events });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load events", error: error.message });
    }
  },

  // Get upcoming events
  getUpcomingEvents: async (req, res) => {
    try {
      const limit = parseInt(req.query.limit) || 10;
      const events = await Event.find({ 
        school: schoolId(req),
        status: "upcoming",
        date: { $gte: new Date() }
      }).sort({ date: 1 }).limit(limit).lean();
      
      res.json({ success: true, data: events });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load upcoming events", error: error.message });
    }
  },

  // Get single event
  getEvent: async (req, res) => {
    try {
      const event = await Event.findOne({ _id: req.params.id, school: schoolId(req) }).lean();
      if (!event) return res.status(404).json({ success: false, message: "Event not found" });
      res.json({ success: true, data: event });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load event", error: error.message });
    }
  },

  // Create event
  createEvent: async (req, res) => {
    try {
      const { title, description, date, endDate, time, location, category, image, maxAttendees, isPublic, tags } = req.body;
      
      if (!title || !date) {
        return res.status(400).json({ success: false, message: "Title and date are required" });
      }

      const event = await Event.create({
        school: schoolId(req),
        title: title.trim(),
        description: description?.trim(),
        date: new Date(date),
        endDate: endDate ? new Date(endDate) : undefined,
        time,
        location,
        category: category || "other",
        image,
        organizer: {
          id: userId(req),
          name: userName(req)
        },
        maxAttendees,
        isPublic: isPublic !== false,
        tags: tags || [],
        createdBy: userId(req)
      });

      res.status(201).json({ success: true, data: event, message: "Event created successfully" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to create event", error: error.message });
    }
  },

  // Update event
  updateEvent: async (req, res) => {
    try {
      const { title, description, date, endDate, time, location, category, image, maxAttendees, isPublic, tags, status } = req.body;
      
      const event = await Event.findOne({ _id: req.params.id, school: schoolId(req) });
      if (!event) return res.status(404).json({ success: false, message: "Event not found" });

      // Check if user is organizer or has permission
      if (String(event.organizer.id) !== String(userId(req)) && req.user.role !== "SCHOOL") {
        return res.status(403).json({ success: false, message: "Not authorized to update this event" });
      }

      if (title) event.title = title.trim();
      if (description !== undefined) event.description = description?.trim();
      if (date) event.date = new Date(date);
      if (endDate !== undefined) event.endDate = endDate ? new Date(endDate) : undefined;
      if (time !== undefined) event.time = time;
      if (location !== undefined) event.location = location;
      if (category) event.category = category;
      if (image !== undefined) event.image = image;
      if (maxAttendees !== undefined) event.maxAttendees = maxAttendees;
      if (isPublic !== undefined) event.isPublic = isPublic;
      if (tags) event.tags = tags;
      if (status) event.status = status;

      await event.save();
      res.json({ success: true, data: event, message: "Event updated successfully" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update event", error: error.message });
    }
  },

  // Delete event
  deleteEvent: async (req, res) => {
    try {
      const event = await Event.findOne({ _id: req.params.id, school: schoolId(req) });
      if (!event) return res.status(404).json({ success: false, message: "Event not found" });

      // Check if user is organizer or has permission
      if (String(event.organizer.id) !== String(userId(req)) && req.user.role !== "SCHOOL") {
        return res.status(403).json({ success: false, message: "Not authorized to delete this event" });
      }

      await Event.findByIdAndDelete(req.params.id);
      res.json({ success: true, message: "Event deleted successfully" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to delete event", error: error.message });
    }
  },

  // RSVP to event
  rsvpEvent: async (req, res) => {
    try {
      const { status } = req.body;
      if (!["going", "interested", "not_going"].includes(status)) {
        return res.status(400).json({ success: false, message: "Invalid RSVP status" });
      }

      const event = await Event.findOne({ _id: req.params.id, school: schoolId(req) });
      if (!event) return res.status(404).json({ success: false, message: "Event not found" });

      // Check if already registered
      const existingIndex = event.attendees.findIndex(a => String(a.userId) === String(userId(req)));
      
      if (existingIndex >= 0) {
        // Update existing RSVP
        event.attendees[existingIndex].rsvpStatus = status;
        event.attendees[existingIndex].respondedAt = new Date();
      } else {
        // Check max attendees limit
        if (event.maxAttendees && event.attendees.filter(a => a.rsvpStatus === "going").length >= event.maxAttendees) {
          return res.status(400).json({ success: false, message: "Event is full" });
        }
        
        // Add new RSVP
        event.attendees.push({
          userId: userId(req),
          name: userName(req),
          rsvpStatus: status
        });
      }

      await event.save();
      res.json({ success: true, data: event.attendees, message: "RSVP updated successfully" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update RSVP", error: error.message });
    }
  },

  // Get event attendees
  getAttendees: async (req, res) => {
    try {
      const event = await Event.findOne({ _id: req.params.id, school: schoolId(req) }, "attendees").lean();
      if (!event) return res.status(404).json({ success: false, message: "Event not found" });
      res.json({ success: true, data: event.attendees || [] });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load attendees", error: error.message });
    }
  }
};
