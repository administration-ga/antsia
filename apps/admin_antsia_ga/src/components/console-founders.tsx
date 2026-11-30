"use client"

import { api, type Id } from "@antsia/api/engine"
import { Button, Field, TextInput } from "@antsia/ui"
import { useMutation, useQuery } from "convex/react"
import { useId, useState } from "react"
import { useTranslation } from "react-i18next"

import { controlStyle, inputStyle, LoadingRows, MotiveAction, panelClass, useOperationDraftGuard } from "./console-operation-controls"

export function ConsoleFounders({ networkId }: { networkId: Id<"networks"> }) {
  const { t } = useTranslation("operations")
  const handleId = useId()
  const [input, setInput] = useState("")
  const [handle, setHandle] = useState("")
  const [waiver, setWaiver] = useState(false)
  const canChange = useOperationDraftGuard()
  const founders = api.modules.diaspora.founders
  const cohort = useQuery(founders.listFoundingAdmissions, { networkId })
  const candidate = useQuery(founders.operatorCandidate, handle ? { networkId, handle } : "skip")
  const admit = useMutation(founders.operatorAdmit)
  const withdraw = useMutation(founders.operatorWithdraw)
  const full = cohort !== undefined && cohort.active.length >= cohort.cohortMax
  const admitted = candidate && cohort?.active.some((row) => row.personId === candidate.personId)
  return <section className={`${panelClass} flex min-w-0 flex-col gap-4`} aria-labelledby={`${handleId}-title`}>
    <h2 id={`${handleId}-title`} className="text-xl font-semibold">{t("founders.title")}</h2>
    {cohort === undefined ? <LoadingRows /> : <>
      <p>{t("founders.count", { current: cohort.active.length, max: cohort.cohortMax })}</p>
      <ul className="grid gap-4">{cohort.active.map((row) => {
        const name = row.person.displayName || row.person.handle || t("teams.neutralMember")
        return <li key={row.admissionId}>
          <p className="font-semibold">{name}</p>
          <p className="break-words text-sm">{row.reason}</p>
          <MotiveAction label={t("founders.withdraw", { name })} danger minLength={10}
            onDecision={(reason) => withdraw({ networkId, personId: row.personId, reason })} />
        </li>
      })}</ul>
      {!full && <form className="flex flex-col items-start gap-2" onSubmit={(event) => {
        event.preventDefault()
        setHandle(input.trim().replace(/^@/, ""))
      }}>
        <Field htmlFor={handleId} label={t("teams.handle")}>
          <TextInput id={handleId} style={inputStyle} value={input} maxLength={80} autoCapitalize="none" spellCheck={false} onChange={(event) => {
            if (handle && !canChange()) return
            setInput(event.target.value)
            setHandle("")
            setWaiver(false)
          }} />
        </Field>
        <Button variant="outline" type="submit" style={controlStyle} disabled={!input.trim()}>{t("teams.find")}</Button>
      </form>}
      {!full && handle && (candidate === undefined ? <LoadingRows /> : candidate === null
        ? <p role="status">{t("teams.notFound")}</p>
        : admitted ? <p role="status">{t("founders.already")}</p>
        : <div className="grid gap-3" key={candidate.personId}>
          <p>{candidate.displayName} @{candidate.handle}</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={waiver} onChange={(event) => { if (canChange()) setWaiver(event.target.checked) }} />
            {t("founders.waiver")}
          </label>
          <MotiveAction key={String(waiver)} label={t("founders.admit", { name: candidate.displayName })} minLength={10}
            onDecision={(reason) => admit({ networkId, personId: candidate.personId, seniorityWaiver: waiver, reason })}
            onSuccess={() => { setHandle(""); setInput(""); setWaiver(false) }} />
        </div>)}
      {cohort.withdrawn.length > 0 && <details>
        <summary>{t("founders.history")}</summary>
        <ul className="mt-2 grid gap-2">{cohort.withdrawn.map((row) => <li key={row.admissionId}>
          <p>{row.person.displayName || row.person.handle || t("teams.neutralMember")}</p>
          <p className="break-words text-sm">{row.withdrawalReason}</p>
        </li>)}</ul>
      </details>}
    </>}
  </section>
}
