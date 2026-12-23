import { Transform, Type } from 'class-transformer';
import { IsEmail, IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TransactionStatus } from '@prisma/client';

const trim = ({ value }: { value: unknown }): unknown => typeof value === 'string' ? value.trim() : value;
const normalizeEmail = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class LoginDto {
  @ApiProperty({ example: 'demo@fincore.test' })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  password!: string;
}

export class ProfileDto {
  @ApiProperty({ example: 'Daniil' })
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  name!: string;
}

export class RegisterDto extends LoginDto {
  @ApiProperty({ example: 'Daniil' })
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  name!: string;
}

export class AccountDto {
  @ApiProperty({ example: 'Everyday' })
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name!: string;
}

class AmountDto {
  @ApiProperty({ example: '1299', description: 'Positive amount in cents as a decimal string' })
  @IsString()
  @Matches(/^[1-9]\d{0,11}$/, { message: 'amountMinor must contain 1 to 12 digits without a leading zero' })
  amountMinor!: string;
}

export class TransferDto extends AmountDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  sourceAccountId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  targetAccountId!: string;

  @ApiPropertyOptional({ example: 'food' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]{1,32}$/)
  categoryId?: string;

  @ApiPropertyOptional({ example: 'Groceries' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(180)
  description?: string;
}

export class PaymentDto extends AmountDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  accountId!: string;
}

export enum SettlementStatus {
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED'
}

export class SettlementDto {
  @ApiProperty({ enum: SettlementStatus })
  @IsEnum(SettlementStatus)
  status!: SettlementStatus;
}

export class WebhookDto extends SettlementDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  eventId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  paymentId!: string;
}

export class PaginationDto {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 10000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  query?: string;
}

export enum Direction {
  IN = 'IN',
  OUT = 'OUT',
  INTERNAL = 'INTERNAL'
}

export class TransactionQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: TransactionStatus })
  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]{1,32}$/)
  categoryId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  accountId?: string;

  @ApiPropertyOptional({ enum: Direction })
  @IsOptional()
  @IsEnum(Direction)
  direction?: Direction;
}

export class AnalyticsQueryDto {
  @ApiPropertyOptional({ default: 6, minimum: 1, maximum: 12 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  months = 6;
}
