import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { CONFIG, Config } from './config';

export function bootstrapHttp(app: INestApplication) {
  const config = app.get<Config>(CONFIG);
  if (config.trustProxy) app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, strictTransportSecurity: config.cookieSecure ? undefined : false }));
  app.use('/api/docs', helmet.contentSecurityPolicy({
    directives: {
      'script-src': ["'self'", "'unsafe-inline'"],
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': ["'self'", 'data:'],
    },
  }));
  app.use(cookieParser());
  if (config.corsOrigins.length) {
    app.enableCors({
      origin: config.corsOrigins,
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Webhook-Signature'],
    });
  }
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  const builder = new DocumentBuilder()
    .setTitle('FinCore')
    .setDescription('Virtual USD accounts, a double-entry ledger and a simulated payment provider')
    .setVersion('1.0')
    .addBearerAuth()
    .addCookieAuth('fincore_refresh')
    .build();
  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, builder), {
    jsonDocumentUrl: '/api/openapi.json',
  });
}
