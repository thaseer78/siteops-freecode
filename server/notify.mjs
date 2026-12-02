import { all, run, id } from './db.mjs'

/** Create an in-app notification for a user (id or user row). */
export function notify(user, { type, title, body = '', message, link = null }) {
  const text = message ?? body ?? ''
  run(
    `INSERT INTO notifications (id, user_id, type, title, body, message, link, action_url, is_read)
     VALUES (?,?,?,?,?,?,?,?,0)`,
    id(), typeof user === 'string' ? user : user.id, type, title, text, text, link, link,
  )
}

/** Notify all active staff (support, admin, super_admin) of new enquiries or audit alerts. */
export function notifyStaff({ type, title, body = '', link = null }) {
  const staff = all(`SELECT id FROM users WHERE role IN ('support','admin','super_admin') AND status = 'active'`)
  for (const s of staff) {
    notify(s.id, { type, title, body, link })
  }
}
