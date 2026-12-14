// test stand-in for lucide-react (not installed offline): same names, plain svg
const I=(n:string)=>(p:any)=><svg data-icon={n} width={p.size||16} height={p.size||16} style={p.style} aria-hidden="true"/>;
export const CheckCircle2=I('check'),XCircle=I('x'),Clock=I('clock'),RefreshCw=I('refresh'),Search=I('search'),History=I('history'),X=I('close');
