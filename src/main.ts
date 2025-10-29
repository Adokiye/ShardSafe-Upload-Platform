
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

function loadEnvFile(filePath: string, accumulator: Map<string, string>) {
  if (!existsSync(filePath)) {
    return;
  }
  //

  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const equalsIndex = line.indexOf('=');
    if (equalsIndex === -1) {
      continue;
    }

    let key = line.slice(0, equalsIndex).trim();
    let value = line.slice(equalsIndex + 1);

    if (key.startsWith('export ')) {
      key = key.slice('export '.length).trim();
    }

    value = value.trim();

    const isDoubleQuoted = value.startsWith('"') && value.endsWith('"');
    const isSingleQuoted = value.startsWith("'") && value.endsWith("'");

    if (!isDoubleQuoted && !isSingleQuoted) {
      const commentIndex = value.indexOf('#');
      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trimEnd();
      }
    }

    if (isDoubleQuoted || isSingleQuoted) {
      value = value.slice(1, -1);
    }

    value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');

    accumulator.set(key, value);
  }
}

function loadEnvironmentVariables() {
  const cwd = process.cwd();
  const envName = process.env.NODE_ENV?.trim();
  const accumulator = new Map<string, string>();

  const files: string[] = ['.env'];
  if (envName) {
    files.push(`.env.${envName}`);
  }
  files.push('.env.local');
  if (envName) {
    files.push(`.env.${envName}.local`);
  }

  const seen = new Set<string>();

  for (const file of files) {
    if (!file || seen.has(file)) {
      continue;
    }
    seen.add(file);
    loadEnvFile(resolve(cwd, file), accumulator);
  }

  for (const [key, value] of accumulator) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}


async function bootstrap() {
  loadEnvironmentVariables();

  const app = await NestFactory.create(AppModule, { cors: true });

  // or customize:
  app.enableCors({
    origin: [
      'http://localhost:3001', // React dev server
      'http://127.0.0.1:3001',
    ],
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: 'Content-Type, Authorization, X-Requested-With',
    credentials: false,
  });

  await app.listen(3000, '0.0.0.0');
}
bootstrap();
