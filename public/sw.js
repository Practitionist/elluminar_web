// Shows the messages that a person allowed in this browser, and opens the page behind one. Nothing else: no page and no file is
// kept here, and no request passes through. Registered by a press on our own button under /account/notifications.

const HOME = "/learn/notifications";

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // The browser wants to see something for every message.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "New message", {
      body: message.body || "Open the page to see it.",
      tag: message.tag,
      icon: "/app-icon/192",
      data: { path: message.path },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let url = new URL(HOME, self.location.origin);
  try {
    const asked = new URL(event.notification.data.path, self.location.origin);
    // Only pages of this site.
    if (asked.origin === self.location.origin) url = asked;
  } catch {
    // Not an address.
  }
  event.waitUntil(self.clients.openWindow(url.href));
});
