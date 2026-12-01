import { useCallback, useState, type ChangeEvent } from 'react'

export type FieldErrors<T> = Partial<Record<keyof T, string>>
export type Validator<T> = (values: T) => FieldErrors<T>

type FieldElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

export function useFormState<T extends Record<string, string | boolean>> (initial: T, validate: Validator<T>) {
  const [values, setValues] = useState<T>(initial)
  const [errors, setErrors] = useState<FieldErrors<T>>({})
  const [submitted, setSubmitted] = useState(false)

  const setField = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setValues((current) => ({ ...current, [key]: value }))
    setErrors((current) => {
      if (!current[key]) return current

      const next = { ...current }

      delete next[key]

      return next
    })
  }, [])

  const bind = useCallback((key: keyof T & string) => ({
    name: key,
    value: String(values[key]),
    onChange: (event: ChangeEvent<FieldElement>) => setField(key, event.target.value as T[typeof key]),
  }), [values, setField])

  const bindCheckbox = useCallback((key: keyof T & string) => ({
    name: key,
    checked: Boolean(values[key]),
    onChange: (event: ChangeEvent<HTMLInputElement>) => setField(key, event.target.checked as T[typeof key]),
  }), [values, setField])

  const submit = useCallback((onValid: (values: T) => void) => {
    const found = validate(values)

    setErrors(found)
    setSubmitted(true)

    if (Object.keys(found).length === 0) onValid(values)
  }, [validate, values])

  const reset = useCallback(() => {
    setValues(initial)
    setErrors({})
    setSubmitted(false)
  }, [initial])

  return { values, errors, submitted, setField, bind, bindCheckbox, submit, reset }
}
