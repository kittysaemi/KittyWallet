import { getTodayInTimezone } from "../../../common/utils/date.util";
import { resolveTimezoneSetting } from "../../settings/domain/settings-policy";

interface TimezoneSettingReader {
  getUserTimezoneSetting(userId: bigint): Promise<unknown>;
}

/** 사용자 설정 timezone 기준 오늘("YYYY-MM-DD"). 미설정이면 Asia/Seoul(시간대정책.md 6.2). */
export async function getUserToday(reader: TimezoneSettingReader, userId: bigint): Promise<string> {
  const timezone = resolveTimezoneSetting(await reader.getUserTimezoneSetting(userId));
  return getTodayInTimezone(timezone);
}
