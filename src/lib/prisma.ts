import { PrismaClient } from '@prisma/client';

// Singleton Prisma client — reused across all tool handlers
const prisma = new PrismaClient();

export default prisma;
