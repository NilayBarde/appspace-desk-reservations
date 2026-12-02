// Carry the loader's ?v= cache-buster to every import so all modules come from the same release.
const q = new URL(import.meta.url).search;
const { etToUtc, todayEt, addDays } = await import(`./time.js${q}`);

// Appspace authenticates these same-origin requests with its session cookies
// (the browser attaches them automatically) plus a custom header on every
// request. The header's value isn't checked — Appspace's own frontend always
// sends "1" — it just has to be present: a plain cross-site form/fetch can't
// set a custom header without triggering a CORS preflight, which blocks the
// request for any origin other than Appspace's own. Without it, even a fully
// authenticated request is rejected with a 401.
export function createApi(fetchFn) {
  async function request(method, path, body) {
    const options = {
      method,
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        "content-type": "application/json;charset=UTF-8",
        "x-appspace-request-timezone": "America/New_York",
        "x-appspace-csrf": "1",
      },
    };
    if (body) options.body = JSON.stringify(body);
    const res = await fetchFn(path, options);
    let data;
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    return { status: res.status, body: data };
  }

  return {
    async verifySession() {
      const today = new Date().toISOString().slice(0, 10);
      const { status } = await request(
        "GET",
        `/api/v3/reservation/users/me/events?startAt=${today}T00:00:00.000Z&endAt=${today}T00:00:01.000Z&limit=1`
      );
      return status !== 401 && status !== 403;
    },

    async getResourceEvents(resourceId, startDate, endDate) {
      const { body } = await request(
        "GET",
        `/api/v3/reservation/resources/${resourceId}/events?sort=startAt&startAt=${startDate}T00:00:00.000Z&endAt=${endDate}T23:59:59.000Z&page=1&start=0&limit=500`
      );
      return body.items || [];
    },

    async createReservation(resourceId, dateStr, startTime, endTime, user, title) {
      return request("POST", "/api/v3/reservation/reservations", {
        resourceIds: [resourceId],
        title: title || "Workspace Reservation",
        effectiveStartAt: `${dateStr}T${startTime}`,
        effectiveEndAt: `${dateStr}T${endTime}`,
        organizer: { id: user.id, name: user.name },
        sensitivity: "Public",
        organizerAvailabilityType: "Busy",
        attendees: [{
          displayName: user.name,
          email: user.email,
          resourceIds: [resourceId],
          attendanceType: "InPerson",
          userId: user.id,
          id: user.id,
        }],
        visitors: [],
        isAllDay: false,
        startTimeZone: "America/New_York",
        endTimeZone: "America/New_York",
      });
    },

    async patchEventDate(eventId, dateStr, startTime, endTime) {
      return request("PATCH", `/api/v3/reservation/events/${eventId}`, {
        startAt: `${dateStr}T${startTime}`,
        endAt: `${dateStr}T${endTime}`,
        reservationStartAt: `${dateStr}T${startTime}`,
        reservationEndAt: `${dateStr}T${endTime}`,
      });
    },

    async getTodayEvents() {
      const today = todayEt();
      const tomorrow = addDays(today, 1);
      const dayStart = `${today}T${etToUtc(today, 0, 0)}`;
      const dayEnd = `${tomorrow}T${etToUtc(tomorrow, 0, 0)}`;
      const { body } = await request(
        "GET",
        `/api/v3/reservation/users/me/events?sort=startAt&status=NotConfirmed%2C%20Pending%2C%20Checkin%2C%20Active&includesourceobject=true&startAt=${dayStart}&endAt=${dayEnd}&page=1&start=0&limit=20`
      );
      return body.items || [];
    },

    async checkinEvent(eventId, resourceIds) {
      return request("POST", `/api/v3/reservation/events/${eventId}/checkin`, {
        resourceIds,
      });
    },

    async deleteReservation(reservationId) {
      return request("DELETE", `/api/v3/reservation/reservations/${reservationId}`);
    },
  };
}
