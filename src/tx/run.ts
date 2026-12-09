// The one transaction flow every write goes through: chain switch, balance check, simulate, sign,
// SENT link, receipt, and revert reasons in the panel's words. BID and SETTLE use it (./auction);
// any other contract action plugs in the same way: describe the call, add the revert names it knows,
// and decide what to say on success. Connecting a wallet lives in ../wallet. Loaded on first use.
import { BaseError, ContractFunctionRevertedError, createClient, custom, InsufficientFundsError, UserRejectedRequestError, type Abi, type TransactionReceipt } from 'viem'
import { getBalance, simulateContract, waitForTransactionReceipt, writeContract } from 'viem/actions'
import { mainnet } from 'viem/chains'
import { etherscanTx } from '../../shared/chain'
import { short } from '../../shared/format'
import { say } from '../term'
import { isRejection, switchToMainnet, type Session } from '../wallet'

export const err = { err: true }

export interface TxCall {
  address: `0x${string}`
  abi: Abi
  functionName: string
  args?: readonly unknown[]
  value?: bigint
  /** Put a revert reason into words. Return true when it was handled; otherwise > FAILED. TRY AGAIN. */
  onRevert?: (errorName: string) => boolean | Promise<boolean>
}

// A bare client plus only the actions used, so the chunk carries a fraction of viem.
export const clientFor = (s: Session) => createClient({ chain: mainnet, transport: custom(s.provider), account: s.account })

/** Runs one contract call from the visitor's wallet. The receipt on success; null once it has said why not. */
export async function runTx(s: Session, call: TxCall): Promise<TransactionReceipt | null> {
  if (!(await switchToMainnet(s.provider))) { say('> SWITCH TO ETHEREUM', err); return null }
  const c = clientFor(s)
  try {
    if (call.value && call.value > (await getBalance(c, { address: s.account }))) { say('> NOT ENOUGH ETH', err); return null }
    const { request } = await simulateContract(c, {
      account: s.account, address: call.address, abi: call.abi, functionName: call.functionName, args: call.args, value: call.value,
    } as never)
    say('> SIGN IN YOUR WALLET')
    const hash = await writeContract(c, request as never)
    say(`> SENT ${short(hash, 2, 2)} ↗`, { href: etherscanTx(hash) })
    const rc = await waitForTransactionReceipt(c, { hash })
    if (rc.status !== 'success') throw new Error(`reverted in ${hash}`)
    return rc
  } catch (e) {
    await explain(e, call.onRevert)
    return null
  }
}

async function explain(e: unknown, onRevert?: TxCall['onRevert']) {
  const be = e instanceof BaseError ? e : null
  if ((be && be.walk((x) => x instanceof UserRejectedRequestError)) || isRejection(e)) return say('> REJECTED', err)
  const revert = be?.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null
  const name = revert?.data?.errorName
  if (name && onRevert && (await onRevert(name))) return
  if (be?.walk((x) => x instanceof InsufficientFundsError)) return say('> NOT ENOUGH ETH', err)
  console.error(e)
  say('> FAILED. TRY AGAIN', err)
}
