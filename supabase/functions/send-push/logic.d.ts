export declare const ALL_AUTHENTICATED_ROLES: readonly string[];
export declare const CADETE_ROLES: readonly string[];
export declare const CUSTOM_SOUNDS_MIN_VERSION_CODE: number;

export interface NotificationPrefs {
  sos_enabled?: boolean;
  controles_enabled?: boolean;
  announcements_enabled?: boolean;
  shifts_enabled?: boolean;
  feria_enabled?: boolean;
  quiet_hours_enabled?: boolean;
  active_from_hour?: number;
  active_to_hour?: number;
  sos_ignore_quiet_hours?: boolean;
}

export interface ClassifiedPush {
  eventType: 'sos' | 'control' | 'admin_announcement' | 'shift' | 'feria';
  eventId: string;
  authorUserId: string | null;
  channelId:
    | 'comuna_sos_v1'
    | 'comuna_sos_v2'
    | 'comuna_control_v2'
    | 'comuna_info_v1'
    | 'comuna_silent_v1';
  legacyChannelId?: 'comuna_sos_v1' | 'comuna_info_v1' | 'comuna_silent_v1';
  priority: 'HIGH' | 'NORMAL';
  ttl: string;
  sound: string | null;
  legacySound?: string | null;
  tag: string | null;
  allowedRoles: readonly string[];
  title: string;
  body: string;
  url: string;
}

export interface FcmPayload {
  message: {
    token: string;
    notification: {
      title: string;
      body: string;
    };
    data: {
      category: string;
      url: string;
      eventId: string;
    };
    android: {
      priority: 'HIGH' | 'NORMAL';
      ttl: string;
      notification: {
        channel_id: string;
        icon: string;
        color: string;
        sound?: string;
        tag?: string;
      };
    };
  };
}

export declare function getArgentinaHour(date?: Date): number;
export declare function isWithinActiveWindow(
  hour: number,
  fromHour?: number,
  toHour?: number
): boolean;
export declare function shouldReceivePushNow(
  eventType: string,
  prefs: NotificationPrefs | null | undefined,
  currentHourAR: number
): boolean;
export declare function parseAlertExtraSafe(rawExtra: unknown): Record<string, unknown>;
export declare function classifyPushWebhookPayload(payload: unknown): ClassifiedPush | null;
export declare function buildFcmMessage(
  token: string,
  classified: ClassifiedPush,
  appVersionCode?: number
): FcmPayload;
export declare function timingSafeStringEqual(a: string, b: string): boolean;
export declare function isDeadFcmTokenError(statusCode: number, responseBody: unknown): boolean;
