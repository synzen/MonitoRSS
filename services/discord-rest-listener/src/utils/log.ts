import { OtlpLogger } from '@monitorss/logger'
import winston from 'winston'
import config from './config'

const timestampFormat = winston.format.timestamp()

const devLog = winston.createLogger({
  transports: [
    new winston.transports.Console(),
  ],
  format: winston.format.combine(
    winston.format.colorize(),
    timestampFormat,
    winston.format.simple(),
  )
})

let otlpLog: OtlpLogger | undefined;

if (config.otlp?.endpoint && config.otlp.service) {
  console.log('Setting up otlp')
  otlpLog = new OtlpLogger({
    env: process.env.NODE_ENV as string,
    endpoint: config.otlp.endpoint,
    headers: config.otlp.headers,
    service: config.otlp.service,
  });
}

export const logTelemetry = (level: string, message: string, meta?: any) => {
  if (otlpLog) {
    otlpLog.log(level as 'debug' | 'info' | 'warn' | 'error', { message, ...meta });
  } else {
    devLog.log(level, message, meta);
  }
}

const log = devLog

export default log
