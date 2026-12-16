'use strict';
/**
 * Request-body validators. Each returns an array of error messages
 * (empty when the input is valid). Used with the validate() middleware.
 */
const { PRIORITIES } = require('./utils/sla');
const { CATEGORIES, STATUSES } = require('./services/ticketService');
const { ROLES } = require('./services/userService');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isText = (v) => typeof v === 'string' && v.trim().length > 0;

function login(body) {
  const errors = [];
  if (!isText(body.email)) errors.push('Email is required.');
  if (!isText(body.password)) errors.push('Password is required.');
  return errors;
}

function newTicket(body) {
  const errors = [];
  if (!isText(body.title)) errors.push('Title is required.');
  else if (body.title.trim().length > 150) errors.push('Title must be 150 characters or fewer.');
  if (!isText(body.description)) errors.push('Description is required.');
  else if (body.description.length > 5000) errors.push('Description is too long (max 5000).');
  if (!CATEGORIES.includes(body.category)) errors.push('Choose a valid category.');
  if (!PRIORITIES.includes(body.priority)) errors.push('Choose a valid priority.');
  return errors;
}

function assign(body) {
  return Number.isInteger(Number(body.assigneeId)) && Number(body.assigneeId) > 0
    ? []
    : ['Choose a technician to assign.'];
}

function status(body) {
  const errors = [];
  if (!STATUSES.includes(body.status)) errors.push('Choose a valid status.');
  if (body.note !== undefined && typeof body.note !== 'string') errors.push('Note must be text.');
  if (typeof body.note === 'string' && body.note.length > 2000) errors.push('Note is too long.');
  return errors;
}

function comment(body) {
  if (!isText(body.note)) return ['Comment cannot be empty.'];
  if (body.note.length > 2000) return ['Comment is too long (max 2000).'];
  return [];
}

function contactTechnician(body) {
  if (!isText(body.message)) return ['Message cannot be empty.'];
  if (body.message.length > 2000) return ['Message is too long (max 2000).'];
  return [];
}

function priority(body) {
  return PRIORITIES.includes(body.priority) ? [] : ['Choose a valid priority.'];
}

function newUser(body) {
  const errors = [];
  if (!isText(body.name)) errors.push('Name is required.');
  if (!isText(body.email) || !EMAIL.test(body.email.trim())) errors.push('A valid email is required.');
  if (!isText(body.password) || body.password.length < 8) {
    errors.push('Password must be at least 8 characters.');
  }
  if (!ROLES.includes(body.role)) errors.push('Choose a valid role.');
  return errors;
}

function updateUser(body) {
  const errors = [];
  if (body.name !== undefined && !isText(body.name)) errors.push('Name cannot be empty.');
  if (body.role !== undefined && !ROLES.includes(body.role)) errors.push('Choose a valid role.');
  if (body.password !== undefined && body.password !== '' && String(body.password).length < 8) {
    errors.push('Password must be at least 8 characters.');
  }
  return errors;
}

module.exports = {
  login,
  newTicket,
  assign,
  status,
  comment,
  contactTechnician,
  priority,
  newUser,
  updateUser,
};
