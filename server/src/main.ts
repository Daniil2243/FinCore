import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { bootstrapHttp } from './setup';
import { CONFIG, Config } from './config';

async function main() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  bootstrapHttp(app);
  app.enableShutdownHooks();
  const { port, host } = app.get<Config>(CONFIG);
  await app.listen(port, host);
}

void main();
