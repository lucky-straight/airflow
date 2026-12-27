// The page forbids code made out of text, which zod would otherwise try to write for speed. This has to run before anything uses zod.
import { config } from 'zod'
config({ jitless: true })
