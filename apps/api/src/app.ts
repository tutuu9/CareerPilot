import 'reflect-metadata';
import type { Services } from '@careerpilot/services';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AnalyticsController, ApplicationController, ConfirmationController, InterviewController, MailController, ReminderController, TableController } from './controllers/applications.js';
import { AuthController } from './controllers/auth.js';
import { ProfileController } from './controllers/profile.js';
import { AiController, ApplyController, DocumentController, GoogleController, SystemController } from './controllers/system.js';
import { EmployerController, SourceController, VacancyController } from './controllers/vacancies.js';
import { AccessGuard, ErrorFilter, SERVICES } from './http.js';

@Module({})
class AppModule {
  static with(services: Services): DynamicModule {
    return {
      module: AppModule,
      controllers: [AuthController, ProfileController, VacancyController, EmployerController, SourceController, ApplicationController, TableController, AnalyticsController, ReminderController, InterviewController, ConfirmationController, MailController, DocumentController, AiController, ApplyController, GoogleController, SystemController],
      providers: [
        { provide: SERVICES, useValue: services },
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    };
  }
}

/** The HTTP layer over ready-made services, so tests can start it with a fake network and clock. */
export async function createApp(services: Services): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(services), { logger: ['error', 'warn'], bodyParser: false });
  app.disable('x-powered-by');
  app.setGlobalPrefix('api');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, strictTransportSecurity: false }));
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  return app;
}
