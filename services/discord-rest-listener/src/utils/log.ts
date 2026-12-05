import setupLogger from '@monitorss/logger'
import config from './config'

const log = setupLogger({
  env: process.env.NODE_ENV as string,
  enableDebugLogs: process.env.LOG_LEVEL === 'debug',
  otlp: config.otlp?.endpoint && config.otlp.service
    ? { endpoint: config.otlp.endpoint, headers: config.otlp.headers, service: config.otlp.service }
    : undefined,
})

export default log
