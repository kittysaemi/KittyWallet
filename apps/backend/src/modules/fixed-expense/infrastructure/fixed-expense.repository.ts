import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../../database/prisma.service";

export const FIXED_EXPENSE_SETTING_KEY = "fixed_expense_auto_enabled";

@Injectable()
export class FixedExpenseRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** 고정지출 자동화 설정(fixed_expense_auto_enabled)을 켠 모든 사용자 ID 목록. */
  async findAllEnabledUserIds(): Promise<bigint[]> {
    const settings = await this.prisma.userSetting.findMany({
      where: { settingKey: FIXED_EXPENSE_SETTING_KEY, settingValue: { equals: true } },
      select: { userId: true }
    });
    return settings.map((s) => s.userId);
  }
}
