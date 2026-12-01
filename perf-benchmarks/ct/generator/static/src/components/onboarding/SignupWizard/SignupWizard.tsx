import { useCallback, useState } from 'react'
import clsx from 'clsx'
import { useFormState, type FieldErrors } from '../../../hooks/useFormState'
import * as styles from './SignupWizard.module.css'

export interface SignupValues extends Record<string, string | boolean> {
  name: string
  email: string
  password: string
  company: string
  teamSize: string
  role: string
  terms: boolean
}

const STEPS = ['Account', 'Workspace', 'Review'] as const
const TEAM_SIZES = ['1–10', '11–50', '51–200', '201+']
const ROLES = ['Engineering', 'Product', 'Design', 'Operations']
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const initialValues: SignupValues = {
  name: '',
  email: '',
  password: '',
  company: '',
  teamSize: '1–10',
  role: 'Engineering',
  terms: false,
}

function validateStep (step: number, values: SignupValues): FieldErrors<SignupValues> {
  const errors: FieldErrors<SignupValues> = {}

  if (step === 0) {
    if (!values.name.trim()) errors.name = 'Enter your full name'
    if (!values.email.trim()) errors.email = 'Enter your work email'
    else if (!EMAIL_PATTERN.test(values.email.trim())) errors.email = 'Enter a valid email address'
    if (values.password.length < 8) errors.password = 'Use at least 8 characters'
  }

  if (step === 1 && !values.company.trim()) errors.company = 'Enter your company name'

  return errors
}

interface SignupWizardProps {
  onComplete?: (values: { name: string, email: string, company: string, teamSize: string, role: string }) => void
}

export function SignupWizard ({ onComplete }: SignupWizardProps) {
  const [step, setStep] = useState(0)
  const [done, setDone] = useState(false)
  const validate = useCallback((values: SignupValues) => validateStep(step, values), [step])
  const form = useFormState(initialValues, validate)
  const { values, errors } = form

  const next = () => form.submit(() => setStep((current) => Math.min(current + 1, STEPS.length - 1)))

  const finish = () => {
    const { name, email, company, teamSize, role } = values

    setDone(true)
    onComplete?.({ name: name.trim(), email: email.trim(), company: company.trim(), teamSize, role })
  }

  if (done) {
    return (
      <section className={styles.wizard} data-test="signup-done">
        <h2 className={styles.title}>Welcome aboard, {values.name.trim().split(' ')[0]}!</h2>
        <p>We’ve set up {values.company.trim()} for a team of {values.teamSize} people.</p>
      </section>
    )
  }

  const field = (key: 'name' | 'email' | 'password' | 'company', label: string, type = 'text') => (
    <label className={styles.field}>
      {label}
      <input
        type={type}
        className={clsx(styles.input, errors[key] && styles.invalid)}
        aria-invalid={Boolean(errors[key])}
        {...form.bind(key)}
        data-test={`signup-${key}`}
      />
      {errors[key] && <span className={styles.error} data-test={`signup-error-${key}`}>{errors[key]}</span>}
    </label>
  )

  return (
    <section className={styles.wizard} aria-labelledby="signup-title">
      <h2 id="signup-title" className={styles.title}>Create your Fernhill workspace</h2>
      <ol className={styles.steps}>
        {STEPS.map((label, index) => (
          <li key={label} className={clsx(styles.step, index === step && styles.current, index < step && styles.complete)}>{label}</li>
        ))}
      </ol>
      <p className={styles.progress} data-test="signup-step">Step {step + 1} of {STEPS.length} · {STEPS[step]}</p>

      {step === 0 && (
        <div className={styles.fields}>
          {field('name', 'Full name')}
          {field('email', 'Work email', 'email')}
          {field('password', 'Password', 'password')}
        </div>
      )}

      {step === 1 && (
        <div className={styles.fields}>
          {field('company', 'Company')}
          <label className={styles.field}>
            Team size
            <select className={styles.input} {...form.bind('teamSize')} data-test="signup-team-size">
              {TEAM_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
          <label className={styles.field}>
            Your role
            <select className={styles.input} {...form.bind('role')} data-test="signup-role">
              {ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
            </select>
          </label>
        </div>
      )}

      {step === 2 && (
        <div className={styles.fields}>
          <dl className={styles.review} data-test="signup-review">
            <dt>Name</dt><dd>{values.name}</dd>
            <dt>Email</dt><dd>{values.email}</dd>
            <dt>Company</dt><dd>{values.company}</dd>
            <dt>Team size</dt><dd>{values.teamSize}</dd>
            <dt>Role</dt><dd>{values.role}</dd>
          </dl>
          <label className={styles.terms}>
            <input type="checkbox" {...form.bindCheckbox('terms')} data-test="signup-terms" />
            I agree to the Fernhill terms of service
          </label>
        </div>
      )}

      <footer className={styles.actions}>
        {step > 0 && <button type="button" className={styles.button} onClick={() => setStep(step - 1)} data-test="signup-back">Back</button>}
        {step < STEPS.length - 1
          ? <button type="button" className={clsx(styles.button, styles.primary)} onClick={next} data-test="signup-next">Next</button>
          : <button type="button" className={clsx(styles.button, styles.primary)} disabled={!values.terms} onClick={finish} data-test="signup-submit">Create account</button>}
      </footer>
    </section>
  )
}
