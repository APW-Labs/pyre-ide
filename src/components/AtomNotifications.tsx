import React from "react";
import { AtomNotification } from "../types/atom";
import { Octicon, OcticonName } from "./Octicon";

interface AtomNotificationsProps {
  notifications: AtomNotification[];
  onDismiss: (id: string) => void;
  onDismissAll: () => void;
}

const ICON_BY_KIND: Record<AtomNotification["kind"], OcticonName> = {
  info: "info",
  success: "check",
  warning: "alert",
  error: "flame",
};

export const AtomNotifications: React.FC<AtomNotificationsProps> = ({
  notifications,
  onDismiss,
  onDismissAll,
}) => {
  if (notifications.length === 0) return null;

  return (
    <div className="atom-notifications" role="status" aria-live="polite">
      {notifications.map((n, index) => (
        <div
          key={n.id}
          className={`atom-notification ${n.kind} has-close ${n.detail ? "has-detail" : ""}`}
        >
          <div className="atom-notification-icon">
            <Octicon name={ICON_BY_KIND[n.kind]} size={16} />
          </div>
          <div className="atom-notification-content">
            <div className="atom-notification-message">{n.message}</div>
            {n.detail && <div className="atom-notification-detail">{n.detail}</div>}
          </div>
          {index === 0 && notifications.length > 1 && (
            <button
              type="button"
              className="atom-btn atom-notification-close-all"
              onClick={onDismissAll}
            >
              Close All
            </button>
          )}
          <button
            type="button"
            className="atom-notification-close"
            aria-label="Dismiss notification"
            onClick={() => onDismiss(n.id)}
          >
            <Octicon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
};
