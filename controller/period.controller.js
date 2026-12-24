const Period = require('../model/period.model');

const getTimeInMinutes = (value) => {
  const time = String(value || '').trim();
  const match = time.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (match) {
    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (minutes > 59 || hours > (match[3] ? 12 : 23)) return null;
    if (match[3]) {
      hours %= 12;
      if (match[3].toUpperCase() === 'PM') hours += 12;
    }
    return hours * 60 + minutes;
  }
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? null : date.getHours() * 60 + date.getMinutes();
};

// Controller to create a timing period
exports.createPeriod = async (req, res) => {
  try {
    const { period, startTime, endTime, status } = req.body;
    const schoolId = req.user.schoolId;
    if (!String(period || '').trim() || !startTime || !endTime) {
      return res.status(400).json({ success: false, message: 'Period, start time, and end time are required' });
    }
    const startMinutes = getTimeInMinutes(startTime);
    const endMinutes = getTimeInMinutes(endTime);
    if (startMinutes === null || endMinutes === null) {
      return res.status(400).json({ success: false, message: 'Enter valid start and end times' });
    }
    if (startMinutes >= endMinutes) {
      return res.status(400).json({ success: false, message: 'End time must be after start time' });
    }
    const newPeriod = new Period({
      period: String(period).trim(),
      startTime,
      endTime,
      status: status || 'Active',
      school: schoolId
    });

    await newPeriod.save();
    res.status(201).json({ success: true, message: 'Timing created successfully', data: newPeriod });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error creating timing', error });
    console.log("Error", error);
  }
};

// Get all timing periods for the school
exports.getPeriods = async (req, res) => {
  try {
    const schoolId = req.user.schoolId;
    const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
    const filter = { school: schoolId };
    if (String(req.query.includeInactive || 'false').toLowerCase() !== 'true') {
      filter.status = 'Active';
    }

    if (!hasPagination) {
      const periods = await Period.find({ school: schoolId }).sort({ createdAt: -1 });
      return res.status(200).json({ success: true, data: periods });
    }

    const requestedPage = Math.max(parseInt(req.query.page || '1', 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit || '10', 10) || 10, 1), 100);
    const total = await Period.countDocuments(filter);
    const totalPages = Math.max(Math.ceil(total / limit), 1);
    const page = Math.min(requestedPage, totalPages);
    const periods = await Period.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    return res.status(200).json({
      success: true,
      data: periods,
      pagination: { page, limit, total, totalPages },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error fetching timings', error });
  }
};

// Get single timing period by ID
exports.getPeriodsWithId = async (req, res) => {
  try {
    const { id } = req.params;
    const period = await Period.findById(id);
    res.status(200).json({ success: true, data: period });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error fetching timing by id', error });
  }
};

// Update timing period
exports.updatePeriod = async (req, res) => {
  try {
    const { period, startTime, endTime, status } = req.body;
    const periodId = req.params.id;
    const schoolId = req.user.schoolId;
    if (period !== undefined && !String(period).trim()) {
      return res.status(400).json({ success: false, message: 'Period name is required' });
    }
    if (startTime && endTime) {
      const startMinutes = getTimeInMinutes(startTime);
      const endMinutes = getTimeInMinutes(endTime);
      if (startMinutes === null || endMinutes === null) {
        return res.status(400).json({ success: false, message: 'Enter valid start and end times' });
      }
      if (startMinutes >= endMinutes) {
        return res.status(400).json({ success: false, message: 'End time must be after start time' });
      }
    }
    const updates = {};
    if (period !== undefined) updates.period = String(period).trim();
    if (startTime !== undefined) updates.startTime = startTime;
    if (endTime !== undefined) updates.endTime = endTime;
    if (status !== undefined) updates.status = status;
    const updatedPeriod = await Period.findOneAndUpdate(
      { _id: periodId, school: schoolId },
      updates,
      { new: true, runValidators: true }
    );
    
    if (!updatedPeriod) {
      return res.status(404).json({ success: false, message: 'Timing not found' });
    }
    
    res.status(200).json({ success: true, message: 'Timing updated successfully', data: updatedPeriod });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error updating timing', error });
  }
};

// Delete timing period
exports.deletePeriod = async (req, res) => {
  try {
    const periodId = req.params.id;
    const schoolId = req.user.schoolId;
    
    const deletedPeriod = await Period.findOneAndDelete({ _id: periodId, school: schoolId });
    
    if (!deletedPeriod) {
      return res.status(404).json({ success: false, message: 'Timing not found' });
    }
    
    res.status(200).json({ success: true, message: 'Timing deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error deleting timing', error });
  }
};