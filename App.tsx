import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AMMORA_FEE_POLICY_VERSION, AmmoraV4LaunchCurveClient,
  ammoraLaunchFactoryV4Abi, ammoraLaunchPoolV4Abi,
  buildCreateAmmoraV4Config, buildCreateAmmoraV4Launch,
  buildSingleSegmentCurve, concentratedDepositQuote,
  getAmmoraV4ConfigAtBlock, getAmmoraV4NextConfigId,
  giwaSepoliaAutoRouteDeployment, giwaSepoliaAutoRoute,
  parseAmmoraV4ConfigCreatedReceipt, parseAmmoraV4LaunchCreatedReceipt, parseAmmoraV4SwapReceipt,
  parseAmmoraV4MigratedReceipt, resolveAmmoraFinalizedHead,
  previewAmmoraLaunchFeeDistribution,
  verifyAmmoraV4CoreAtBlock, assertAmmoraV4Config,
  AmmoraV4MigrationMode,
} from '@ammora-protocol/sdk';
import {
  createPublicClient, createWalletClient, custom, defineChain, encodeFunctionData,
  erc20Abi, formatUnits, getAddress, http, isAddress, parseUnits,
  type Address, type Hex, type PublicClient, type WalletClient,
} from 'viem';

declare global { interface Window { ethereum?: any } }
const deployment = giwaSepoliaAutoRouteDeployment;
const launch = deployment.contracts.launch;
const chain = defineChain({ id: deployment.chain.id, name: deployment.chain.name, nativeCurrency: deployment.chain.nativeCurrency, rpcUrls: { default: { http: [deployment.chain.rpcUrls[0]] } }, ...(deployment.chain.blockExplorerUrl ? { blockExplorers: { default: { name: 'GIWA Explorer', url: deployment.chain.blockExplorerUrl } } } : {}) });
const core = { configRegistry: launch.configRegistry, launchFactory: launch.factory, graduationAdapter: launch.graduationAdapter, feePolicy: launch.feePolicy };
const ZERO = '0x0000000000000000000000000000000000000000';
type ConfigEntry = Awaited<ReturnType<typeof getAmmoraV4ConfigAtBlock>>;
type Preview = { title: string; to: Address; data: Hex; value?: bigint; gas?: bigint; detail: Record<string,string> };
const fmt = (n: bigint | number | undefined, decimals=18) => n === undefined ? '—' : typeof n === 'bigint' ? formatUnits(n, decimals) : String(n);
const short = (s?: string) => s ? `${s.slice(0,7)}…${s.slice(-5)}` : '—';

export default function App() {
  const [publicClient] = useState<PublicClient>(() => createPublicClient({ chain, transport: http() }));
  const [wallet, setWallet] = useState<WalletClient | null>(null);
  const [account, setAccount] = useState<Address | null>(null);
  const [networkOk, setNetworkOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Connect a wallet to begin. All writes remain in preview until you confirm.');
  const [tab, setTab] = useState<'launch'|'trade'|'graduate'>('launch');
  const [configs, setConfigs] = useState<ConfigEntry[]>([]);
  const [configId, setConfigId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [template, setTemplate] = useState<ConfigEntry | null>(null);
  const [saleSupply, setSaleSupply] = useState('100000000');
  const [graduationTarget, setGraduationTarget] = useState('1');
  const [tokenName, setTokenName] = useState('GIWA PUMP Token');
  const [tokenSymbol, setTokenSymbol] = useState('GPUMP');
  const [metadataURI, setMetadataURI] = useState('ipfs://YOUR_METADATA_CID/metadata.json');
  const [curve, setCurve] = useState('');
  const [token, setToken] = useState('');
  const [direction, setDirection] = useState<'buy'|'sell'>('buy');
  const [amount, setAmount] = useState('0.01');
  const [slippage, setSlippage] = useState('100');
  const [tradePreview, setTradePreview] = useState<any>(null);
  const [tradePreviewText, setTradePreviewText] = useState('');
  const [writePreview, setWritePreview] = useState<Preview | null>(null);
  const [graduation, setGraduation] = useState<any>(null);
  const [feeView, setFeeView] = useState<ConfigEntry | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);

  const finalizedBlock = useCallback(async () => resolveAmmoraFinalizedHead([publicClient], giwaSepoliaAutoRoute.finality), [publicClient]);
  const verify = useCallback(async (block: bigint) => {
    const actual = await publicClient.getChainId();
    if (actual !== 91342) throw new Error(`RPC chain mismatch: ${actual}`);
    if (deployment.chain.id !== 91342 || launch.protocolVersion !== 4) throw new Error('SDK deployment catalog is not GIWA Sepolia V4');
    await verifyAmmoraV4CoreAtBlock(publicClient, core, block);
  }, [publicClient]);

  const refreshConfigs = useCallback(async () => {
    setBusy(true);
    try {
      const block = await finalizedBlock(); await verify(block);
      const next = await getAmmoraV4NextConfigId(publicClient, launch.configRegistry, block);
      const first = next > 13n ? next - 12n : 1n;
      const count = Number(next > 13n ? 12n : next - 1n);
      const found: ConfigEntry[] = [];
      for (let i=0; i<count; i++) found.push(await getAmmoraV4ConfigAtBlock(publicClient, launch.configRegistry, first + BigInt(i), block));
      setConfigs(found.filter(x=>x.enabled));
      if (!templateId && found.some(x=>x.enabled)) setTemplateId(String(found.find(x=>x.enabled)!.configId));
      if (!configId && found.some(x=>x.enabled)) setConfigId(String(found.find(x=>x.enabled)!.configId));
      setMessage(`Deployment verified at finalized block ${block}. ${found.filter(x=>x.enabled).length} enabled Config(s) loaded.`);
    } catch(e:any) { setMessage(e?.message ?? String(e)); }
    finally { setBusy(false); }
  }, [finalizedBlock, verify, publicClient, templateId, configId]);

  useEffect(()=>{ if(account) void refreshConfigs(); },[account]);
  useEffect(()=>{ const c=configs.find(x=>String(x.configId)===templateId) ?? null; setTemplate(c); setFeeView(c); },[configs,templateId]);

  const connect = async () => {
    if (!window.ethereum) { setMessage('No injected wallet found. Install MetaMask or another EIP-1193 wallet.'); return; }
    setBusy(true);
    try {
      const accounts = await window.ethereum.request({method:'eth_requestAccounts'});
      const chainId = await window.ethereum.request({method:'eth_chainId'});
      if (BigInt(chainId) !== 91342n) {
        try { await window.ethereum.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x164ce'}]}); }
        catch(err:any) {
          if (err?.code !== 4902) throw err;
          await window.ethereum.request({method:'wallet_addEthereumChain',params:[{chainId:'0x164ce',chainName:chain.name,nativeCurrency:chain.nativeCurrency,rpcUrls:[deployment.chain.rpcUrls[0]],blockExplorerUrls:deployment.chain.blockExplorerUrl?[deployment.chain.blockExplorerUrl]:[]}]});
        }
      }
      const addr=getAddress(accounts[0]);
      const w=createWalletClient({account:addr,chain,transport:custom(window.ethereum)});
      setWallet(w); setAccount(addr); setNetworkOk(true); setMessage(`Connected ${short(addr)} on GIWA Sepolia.`);
    } catch(e:any) { setMessage(e?.shortMessage ?? e?.message ?? String(e)); }
    finally { setBusy(false); }
  };

  const loadCurve = async () => {
    if (!isAddress(curve)) throw new Error('Enter a valid bonding-curve address.');
    const block=await finalizedBlock(); await verify(block);
    const sdk=new AmmoraV4LaunchCurveClient(publicClient,getAddress(curve),core);
    const state=await sdk.getStateAtBlock(block);
    const factoryToken=await publicClient.readContract({address:launch.factory,abi:ammoraLaunchFactoryV4Abi,functionName:'tokenForCurve',args:[getAddress(curve)],blockNumber:block});
    if(factoryToken===ZERO || factoryToken.toLowerCase()!==state.baseToken.toLowerCase() || state.feePolicy.toLowerCase()!==launch.feePolicy.toLowerCase() || state.feePolicyVersion!==AMMORA_FEE_POLICY_VERSION) throw new Error('Curve is not authenticated against the pinned GIWA V4 factory and fee policy.');
    setToken(state.baseToken); setGraduation({ ...state, block, curve }); setTradePreview(null); setTradePreviewText('');
    setMessage(`Curve loaded at block ${block}. Status: ${state.status===1?'Active':state.status===2?'Ready to graduate':'Graduated'}.`);
  };

  const createConfigPreview = async () => {
    if(!account || !template) throw new Error('Connect wallet and select an enabled template Config.');
    const block=await finalizedBlock(); await verify(block);
    const live=await getAmmoraV4ConfigAtBlock(publicClient,launch.configRegistry,BigInt(templateId),block);
    if(!live.enabled || live.configHash!==template.configHash) throw new Error('Template changed or is disabled. Refresh Configs.');
    const sale=parseUnits(saleSupply,live.config.tokenDecimals);
    const threshold=parseUnits(graduationTarget,18);
    if(sale<=0n || threshold<=0n) throw new Error('Sale supply and graduation target must be positive.');
    if(live.config.migrationMode!==AmmoraV4MigrationMode.Concentrated) throw new Error('This builder supports the official concentrated-graduation template path only. Select a supported template.');
    const segments=buildSingleSegmentCurve(live.config.startSqrtPrice,sale,threshold);
    const segment=segments[0]; if(!segment) throw new Error('Official curve builder returned no segment.');
    const range={sqrtPriceX64:segment.upperSqrtPrice,sqrtMinPriceX64:segment.lowerSqrtPrice,sqrtMaxPriceX64:segment.upperSqrtPrice*2n};
    const qFee=threshold*BigInt(live.config.migrationQuoteFeeBps)/10000n;
    const deposit=concentratedDepositQuote(range,{quoteAmount:threshold-qFee});
    const vest=live.config.lockedBaseVesting;
    const locked=vest.cliffUnlockAmount+vest.amountPerPeriod*BigInt(vest.numberOfPeriods);
    const config={...live.config,totalSupply:sale+deposit.baseAmount+locked,migrationQuoteThreshold:threshold,migrationBaseThreshold:deposit.baseAmount,postMigrationSqrtMinPrice:range.sqrtMinPriceX64,postMigrationSqrtMaxPrice:range.sqrtMaxPriceX64,postMigrationLiquidity:deposit.liquidity,partnerRecipient:account};
    assertAmmoraV4Config(config,segments);
    const tx={to:launch.configRegistry,...buildCreateAmmoraV4Config(config,segments,account)};
    await publicClient.call({account,to:tx.to,data:tx.data,value:0n,blockNumber:block});
    const gas=await publicClient.estimateGas({account,to:tx.to,data:tx.data,value:0n});
    const gasPrice=await publicClient.getGasPrice();
    const split=previewAmmoraLaunchFeeDistribution(10000n,config.creatorShareOfNonProtocolBps,false);
    const review={title:'Register immutable launch Config',to:tx.to,data:tx.data,gas,detail:{'Network':'GIWA Sepolia (91342)','Template':`#${templateId} · ${live.configHash}`,'Config owner':account,'Partner fee beneficiary':account,'Fee terms':`Inherited unchanged: cliff ${live.config.cliffFeeBps} bps; Creator share ${live.config.creatorShareOfNonProtocolBps} bps of non-protocol share`,'Illustrative 10,000-raw fee split':JSON.stringify(split,(_,v)=>typeof v==='bigint'?v.toString():v),'Preferred owner fee':'1.5% is not applied; no approved 1.5% fee parameter was identified.','Graduation target':`${graduationTarget} WETH-equivalent raw quote units (18 decimals)`,'Sale supply':`${saleSupply} tokens (${live.config.tokenDecimals} decimals)`,'Transaction value':'0 native ETH','Estimated network fee':`${fmt(gas*gasPrice)} native ETH` } };
    setWritePreview(review); setShowConfirm(false); setMessage('Config transaction simulated and estimated. Review the complete plan before confirming.');
  };

  const createTokenPreview = async () => {
    if(!account) throw new Error('Connect wallet first.');
    const block=await finalizedBlock(); await verify(block);
    const id=BigInt(configId); const entry=await getAmmoraV4ConfigAtBlock(publicClient,launch.configRegistry,id,block);
    if(!entry.enabled) throw new Error('Selected Config is disabled.');
    const tx=buildCreateAmmoraV4Launch({name:tokenName,symbol:tokenSymbol,metadataURI,creatorMetadataURI:metadataURI,tokenDecimals:entry.config.tokenDecimals},id,entry.config.poolCreationFee);
    const request={to:launch.factory,...tx};
    await publicClient.call({account,to:request.to,data:request.data,value:request.value??0n,blockNumber:block});
    const gas=await publicClient.estimateGas({account,to:request.to,data:request.data,value:request.value??0n});
    const gasPrice=await publicClient.getGasPrice();
    setWritePreview({title:'Create token and bonding curve',to:request.to,data:request.data,value:request.value??0n,gas,detail:{'Network':'GIWA Sepolia (91342)','Factory':launch.factory,'Config':`#${configId} · ${entry.configHash}`,'Token':`${tokenName} (${tokenSymbol})`,'Decimals':String(entry.config.tokenDecimals),'Metadata':metadataURI,'Native creation fee':fmt(request.value??0n),'Gas estimate':gas.toString(),'Estimated network fee':`${fmt(gas*gasPrice)} native ETH`}});
    setShowConfirm(false); setMessage('Token creation is simulated. No wallet signature has been requested.');
  };

  const previewTrade = async () => {
    if(!account || !isAddress(curve)) throw new Error('Connect wallet and load a valid curve.');
    const block=await finalizedBlock(); await verify(block);
    const sdk=new AmmoraV4LaunchCurveClient(publicClient,getAddress(curve),core);
    const state=await sdk.getStateAtBlock(block);
    if(state.status!==1) throw new Error('Bonding curve is not active. Use the Graduation view.');
    const tokenIn=direction==='buy'?state.quoteToken:state.baseToken;
    const decimals=await publicClient.readContract({address:tokenIn,abi:erc20Abi,functionName:'decimals',blockNumber:block});
    const amountRaw=parseUnits(amount,Number(decimals));
    const baseForQuote=direction==='sell';
    const factoryToken=await publicClient.readContract({address:launch.factory,abi:ammoraLaunchFactoryV4Abi,functionName:'tokenForCurve',args:[getAddress(curve)],blockNumber:block});
    if(factoryToken===ZERO || factoryToken.toLowerCase()!==state.baseToken.toLowerCase() || state.feePolicy.toLowerCase()!==launch.feePolicy.toLowerCase() || state.feePolicyVersion!==AMMORA_FEE_POLICY_VERSION) throw new Error('Curve authentication failed.');
    const {quote,fill,wouldLeaveTerminalDust}=await sdk.inspectExactInputAtBlock(amountRaw,baseForQuote,block);
    if(fill.kind==='terminal-dust'||wouldLeaveTerminalDust||fill.kind!=='full') throw new Error(`Trade blocked by official fill check: ${fill.kind}; terminal dust=${wouldLeaveTerminalDust}.`);
    const bps=Number(slippage); if(!Number.isInteger(bps)||bps<0||bps>1000) throw new Error('Slippage must be 0–1000 bps.');
    const min=quote.amountOut*BigInt(10000-bps)/10000n;
    const tx={to:getAddress(curve),data:encodeFunctionData({abi:ammoraLaunchPoolV4Abi,functionName:'swapExactInput',args:[amountRaw,min===0n?1n:min,baseForQuote,fill.allowPartialFill,account,BigInt(Math.floor(Date.now()/1000)+1200)]})};
    const allowance=await publicClient.readContract({address:tokenIn,abi:erc20Abi,functionName:'allowance',args:[account,getAddress(curve)],blockNumber:block});
    const needsApproval=allowance<quote.amountIn;
    const approvalData=encodeFunctionData({abi:erc20Abi,functionName:'approve',args:[getAddress(curve),quote.amountIn]});
    const gas=needsApproval?await publicClient.estimateGas({account,to:tokenIn,data:approvalData}):await publicClient.estimateGas({account,to:tx.to,data:tx.data});
    if(!needsApproval) await publicClient.call({account,to:tx.to,data:tx.data,blockNumber:block});
    const gasPrice=await publicClient.getGasPrice();
    const symbol=await publicClient.readContract({address:tokenIn,abi:erc20Abi,functionName:'symbol',blockNumber:block});
    const outDecimals=await publicClient.readContract({address:direction==='buy'?state.baseToken:state.quoteToken,abi:erc20Abi,functionName:'decimals',blockNumber:block});
    const outSymbol=await publicClient.readContract({address:direction==='buy'?state.baseToken:state.quoteToken,abi:erc20Abi,functionName:'symbol',blockNumber:block});
    const p={block,tokenIn,amountRaw,quote,fill,tx,gas,allowance,needsApproval,symbol,outDecimals,outSymbol,minimum:min,approvalData};
    setTradePreview(p);
    setTradePreviewText(`${direction.toUpperCase()} ${fmt(amountRaw,Number(decimals))} ${symbol} → expected ${fmt(quote.amountOut,Number(outDecimals))} ${outSymbol}; minimum ${fmt(min,Number(outDecimals))} ${outSymbol}.`);
    setWritePreview({title:`${direction==='buy'?'Buy':'Sell'} on bonding curve`,to:needsApproval?tokenIn:tx.to,data:needsApproval?approvalData:tx.data,gas,detail:{'Snapshot block':block.toString(),'Curve':curve,'Direction':direction.toUpperCase(),'Input':`${fmt(amountRaw,Number(decimals))} ${symbol}`,'Expected output':`${fmt(quote.amountOut,Number(outDecimals))} ${outSymbol}`,'Minimum output':`${fmt(min,Number(outDecimals))} ${outSymbol}`,'Curve fee':`${fmt(quote.fee,Number(decimals))} ${symbol}`,'Approval required':needsApproval?'Yes — exact input approval only':'No','Transaction to be confirmed':needsApproval?`Approve ${fmt(quote.amountIn,Number(decimals))} ${symbol} to ${short(curve)}`:'Swap exact input','Gas estimate':gas.toString(),'Estimated network fee':`${fmt(gas*gasPrice)} native ETH`,'Swap simulation':'After approval, obtain a fresh quote and simulate again.','Slippage':`${bps} bps`}});
    setShowConfirm(false); setMessage('Quote and swap simulation completed. The quote is a snapshot, not an execution guarantee.');
  };

  const previewGraduation = async () => {
    if(!account || !isAddress(curve)) throw new Error('Connect wallet and load a curve.');
    const block=await finalizedBlock(); await verify(block);
    const sdk=new AmmoraV4LaunchCurveClient(publicClient,getAddress(curve),{launchFactory:launch.factory,feePolicy:launch.feePolicy});
    const state=await sdk.getStateAtBlock(block);
    setGraduation({...state,block,curve});
    if(state.status===3) { setWritePreview(null); setMessage(`Already graduated. Canonical pool: ${state.canonicalPool}`); return; }
    if(state.status!==2) { setWritePreview(null); setMessage('Curve is active; it has not reached ReadyToMigrate.'); return; }
    const plan=await sdk.planMigrateAtBlock(block);
    await publicClient.call({account,...plan.transaction,blockNumber:block});
    const gas=await publicClient.estimateGas({account,to:plan.transaction.to,data:plan.transaction.data,value:plan.transaction.value??0n});
    const gasPrice=await publicClient.getGasPrice();
    setWritePreview({title:'Graduate and migrate liquidity',to:plan.transaction.to,data:plan.transaction.data,value:plan.transaction.value??0n,gas,detail:{'Network':'GIWA Sepolia (91342)','Curve':curve,'State':'ReadyToMigrate','Snapshot block':block.toString(),'Destination': 'SDK-planned concentrated liquidity pool','Gas estimate':gas.toString(),'Estimated network fee':`${fmt(gas*gasPrice)} native ETH`,'Transaction':'Separate migration; no token buy included'}});
    setShowConfirm(false); setMessage('Migration plan simulated. Review and explicitly confirm to request a wallet signature.');
  };

  const confirmWrite = async () => {
    if(!wallet||!account||!writePreview) return;
    setBusy(true); setShowConfirm(false);
    try {
      if(writePreview.title.startsWith('Buy')||writePreview.title.startsWith('Sell')) {
        if(!tradePreview) throw new Error('Trade quote expired; quote again.');
        if(tradePreview.needsApproval) {
          const approvalData=tradePreview.approvalData as Hex;
          const approvalGas=await publicClient.estimateGas({account,to:tradePreview.tokenIn,data:approvalData});
          const approvalHash=await wallet.sendTransaction({account,chain,to:tradePreview.tokenIn,data:approvalData,gas:approvalGas});
          await publicClient.waitForTransactionReceipt({hash:approvalHash});
          setMessage(`Exact allowance confirmed (${approvalHash}). Re-quote at a fresh block; swap remains unsubmitted.`); setTradePreview(null); setWritePreview(null); return;
        }
        const block=await finalizedBlock(); await verify(block);
        const sim=await publicClient.call({account,to:writePreview.to,data:writePreview.data,blockNumber:block});
        const gas=await publicClient.estimateGas({account,to:writePreview.to,data:writePreview.data});
        const hash=await wallet.sendTransaction({account,chain,to:writePreview.to,data:writePreview.data,gas});
        const receipt=await publicClient.waitForTransactionReceipt({hash});
        const settled=parseAmmoraV4SwapReceipt(receipt,getAddress(curve),{trader:account,recipient:account,baseForQuote:direction==='sell',requestedAmountIn:tradePreview.amountRaw,minimumAmountOut:tradePreview.minimum});
        setMessage(`Swap receipt verified in block ${receipt.blockNumber}. Consumed ${settled.consumedAmountIn}; output ${settled.amountOut}; tx: ${hash}`); setTradePreview(null); setWritePreview(null); return;
      }
      const block=await finalizedBlock(); await verify(block);
      await publicClient.call({account,to:writePreview.to,data:writePreview.data,value:writePreview.value??0n,blockNumber:block});
      const hash=await wallet.sendTransaction({account,chain,to:writePreview.to,data:writePreview.data,value:writePreview.value??0n,gas:writePreview.gas});
      const receipt=await publicClient.waitForTransactionReceipt({hash});
      if(writePreview.title==='Create token and bonding curve') {
        const created=parseAmmoraV4LaunchCreatedReceipt(receipt,launch.factory);
        if(created.configId!==BigInt(configId)) throw new Error('Launch receipt Config ID mismatch; reconcile manually before retrying.');
        setToken(created.token); setCurve(created.curve); setMessage(`Token created: ${created.token}; curve: ${created.curve}; tx: ${hash}`);
      } else if(writePreview.title==='Register immutable launch Config') {
        const created=parseAmmoraV4ConfigCreatedReceipt(receipt,launch.configRegistry);
        setConfigId(String(created.configId)); setMessage(`Config #${created.configId} registered. Hash: ${created.configHash}. Tx: ${hash}`); await refreshConfigs();
      } else {
        const migrated=parseAmmoraV4MigratedReceipt(receipt,getAddress(curve));
        const verifiedState=await new AmmoraV4LaunchCurveClient(publicClient,getAddress(curve),{launchFactory:launch.factory,feePolicy:launch.feePolicy}).getStateAtBlock(receipt.blockNumber);
        if(verifiedState.status!==3||verifiedState.canonicalPool.toLowerCase()!==migrated.canonicalPool.toLowerCase()) throw new Error('Migration receipt/state mismatch; reconcile before retrying.');
        setGraduation((v:any)=>({...v,status:3,canonicalPool:migrated.canonicalPool}));
        setMessage(`Graduation confirmed. Canonical pool: ${migrated.canonicalPool}. Tx: ${hash}`);
      }
      setWritePreview(null);
    } catch(e:any) { setMessage(e?.shortMessage??e?.message??String(e)); }
    finally { setBusy(false); }
  };

  const run = async (fn:()=>Promise<void>) => { setBusy(true); try { await fn(); } catch(e:any) { setMessage(e?.shortMessage??e?.message??String(e)); } finally { setBusy(false); } };
  const selectedTemplate=useMemo(()=>configs.find(x=>String(x.configId)===templateId),[configs,templateId]);

  return <div className="shell">
    <header className="top"><div className="brand"><div className="logo">G</div><div><b>GIWA PUMP</b><small>AMMORA LAUNCHPAD · TESTNET</small></div></div><div className="network"><span className="dot"/> GIWA SEPOLIA <span className="muted">91342</span></div><button className="connect" onClick={connect} disabled={busy}>{account?short(account):'Connect wallet'}</button></header>
    <main>
      <section className="hero"><div className="eyebrow">BUILD · LAUNCH · TRADE · GRADUATE</div><h1>Launch tokens.<br/><em>On GIWA.</em></h1><p>A transparent launchpad powered by the Ammora TypeScript SDK. Every write is simulated, quoted and shown before your wallet is asked to sign.</p><div className="hero-meta"><span>SDK <b>0.4.4</b></span><span>Deployment <b>V4 Auto-route</b></span><span>Owner fee preference <b>1.5% · not assumed</b></span></div></section>
      <section className="status"><div><span className="dot"/> {networkOk?'Wallet connected':'Wallet not connected'}</div><span>{account??'Connect MetaMask or EIP-1193 wallet'}</span><button className="textbtn" onClick={()=>run(refreshConfigs)} disabled={busy}>Refresh on-chain Configs ↗</button></section>
      <nav className="tabs"><button className={tab==='launch'?'active':''} onClick={()=>setTab('launch')}>01 / Launch</button><button className={tab==='trade'?'active':''} onClick={()=>setTab('trade')}>02 / Trade</button><button className={tab==='graduate'?'active':''} onClick={()=>setTab('graduate')}>03 / Graduation</button></nav>
      {tab==='launch'&&<div className="panelgrid"><section className="panel"><div className="sectionhead"><span>01</span><h2>Launch configuration</h2></div><p className="muted">Choose an enabled on-chain Config as a template. The SDK-derived Config inherits its supported fee schedule, curve and LP policy.</p>
        <label>Enabled template Config</label><select value={templateId} onChange={e=>setTemplateId(e.target.value)}><option value="">Select template</option>{configs.map(c=><option key={String(c.configId)} value={String(c.configId)}>#{String(c.configId)} · {short(c.identity.owner)} · {c.config.cliffFeeBps} bps cliff fee</option>)}</select>
        {selectedTemplate&&<div className="fee-card"><div className="row"><b>On-chain fee preset #{String(selectedTemplate.configId)}</b><span className="pill">Enabled</span></div><div className="metrics"><div><small>Cliff fee</small><b>{selectedTemplate.config.cliffFeeBps} bps</b></div><div><small>Creator share</small><b>{selectedTemplate.config.creatorShareOfNonProtocolBps} bps</b></div><div><small>Fee beneficiary</small><b>{short(selectedTemplate.config.partnerRecipient)}</b></div></div><small className="muted">All fee schedule and LP/vesting fields remain inherited. Partner fee beneficiary is set to the connected Config owner for the new Config.</small></div>}
        <div className="callout"><b>1.5% preference</b><p>Not applied as a custom fee. The application offers only actual enabled Config presets read from GIWA. Select a preset above; the exact inherited rates and recipient are shown before signing.</p></div>
        <div className="fields two"><div><label>Curve sale supply ({selectedTemplate?.config.tokenDecimals??9} decimals)</label><input value={saleSupply} onChange={e=>setSaleSupply(e.target.value)}/></div><div><label>Graduation quote target (18 decimals)</label><input value={graduationTarget} onChange={e=>setGraduationTarget(e.target.value)}/></div></div>
        <button className="primary" disabled={!account||!selectedTemplate||busy} onClick={()=>run(createConfigPreview)}>Preview new Config</button>
      </section><section className="panel"><div className="sectionhead"><span>02</span><h2>Create a token</h2></div><p className="muted">Use a confirmed Config ID. Token decimals and native creation fee are taken from that immutable Config.</p><label>Config ID</label><select value={configId} onChange={e=>setConfigId(e.target.value)}><option value="">Select Config</option>{configs.map(c=><option key={String(c.configId)} value={String(c.configId)}>#{String(c.configId)} · {c.config.tokenDecimals} decimals · {short(c.identity.feeClaimer)}</option>)}</select>
        <label>Token name</label><input value={tokenName} onChange={e=>setTokenName(e.target.value)}/><label>Symbol</label><input value={tokenSymbol} onChange={e=>setTokenSymbol(e.target.value)}/><label>Metadata URI</label><input value={metadataURI} onChange={e=>setMetadataURI(e.target.value)}/><button className="primary" disabled={!account||!configId||busy} onClick={()=>run(createTokenPreview)}>Preview token creation</button>
      </section></div>}
      {tab==='trade'&&<section className="panel"><div className="sectionhead"><span>02</span><h2>Bonding-curve market</h2></div><label>Curve address</label><div className="inline"><input value={curve} onChange={e=>setCurve(e.target.value)} placeholder="0x…"/><button className="secondary" onClick={()=>run(loadCurve)} disabled={busy}>Load curve</button></div>{graduation&&<div className="metrics marketmetrics"><div><small>Base token</small><b>{short(graduation.baseToken)}</b></div><div><small>Quote token</small><b>{short(graduation.quoteToken)}</b></div><div><small>Curve status</small><b>{graduation.status===1?'Active':graduation.status===2?'Ready to migrate':'Graduated'}</b></div></div>}
        <div className="seg"><button className={direction==='buy'?'selected':''} onClick={()=>{setDirection('buy');setTradePreview(null);}}>Buy</button><button className={direction==='sell'?'selected':''} onClick={()=>{setDirection('sell');setTradePreview(null);}}>Sell</button></div><div className="fields two"><div><label>Amount in</label><input value={amount} onChange={e=>setAmount(e.target.value)}/></div><div><label>Slippage (bps, max 1000)</label><input value={slippage} onChange={e=>setSlippage(e.target.value)}/></div></div><button className="primary" disabled={!account||!curve||busy} onClick={()=>run(previewTrade)}>Get quote & simulate</button>
        {tradePreviewText&&<div className="quote-result"><small>QUOTED RESULT</small><b>{tradePreviewText}</b><p className="muted">Block {String(tradePreview.block)} · {tradePreview.needsApproval?'Exact ERC-20 approval required':'Allowance sufficient'}</p></div>}
      </section>}
      {tab==='graduate'&&<section className="panel"><div className="sectionhead"><span>03</span><h2>Graduation monitor</h2></div><p className="muted">The final buy and migration are separate operations. This view never submits an automatic final buy.</p><label>Curve address</label><div className="inline"><input value={curve} onChange={e=>setCurve(e.target.value)} placeholder="0x…"/><button className="secondary" onClick={()=>run(loadCurve)} disabled={busy}>Read state</button></div><button className="primary" onClick={()=>run(previewGraduation)} disabled={!account||!curve||busy}>Check migration readiness & preview</button>{graduation&&<div className="fee-card"><div className="row"><b>Curve state</b><span className="pill">{graduation.status===1?'Active':graduation.status===2?'ReadyToMigrate':'Migrated'}</span></div><p>Base: {graduation.baseToken}</p><p>Quote: {graduation.quoteToken}</p>{graduation.canonicalPool&&<p>Canonical pool: {graduation.canonicalPool}</p>}</div>}</section>}
      {writePreview&&<section className="preview"><div className="sectionhead"><span>PREVIEW</span><h2>{writePreview.title}</h2></div><div className="detailgrid">{Object.entries(writePreview.detail).map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div><div className="txline"><span>To</span><code>{writePreview.to}</code></div>{writePreview.gas&&<div className="txline"><span>Estimated gas</span><b>{writePreview.gas.toString()}</b></div>}{writePreview.value!==undefined&&<div className="txline"><span>Native transaction value</span><b>{fmt(writePreview.value)} ETH</b></div>}<div className="actions"><button className="secondary" onClick={()=>{setWritePreview(null);setShowConfirm(false);}}>Discard preview</button><button className="primary" disabled={busy||!account} onClick={()=>setShowConfirm(true)}>Review & confirm</button></div>{showConfirm&&<div className="confirm"><b>Explicit confirmation required</b><p>This will request a wallet signature for the transaction shown above. Network, recipient, calldata and value will be re-simulated before submission.</p><button className="primary" disabled={busy} onClick={()=>void confirmWrite()}>I confirm — request wallet signature</button></div>}</section>}
      <div className="notice" role="status">{busy?'Working… ':''}{message}</div>
      <footer><span>GIWA PUMP · Ammora SDK 0.4.4</span><span>Testnet only · No private keys stored</span></footer>
    </main>
  </div>;
}
