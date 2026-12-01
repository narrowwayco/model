const LOGIN_URL='https://w3e145ynx4.execute-api.ap-northeast-2.amazonaws.com/model_user_setting?func=machine-login';
function createDevelopmentLogin({saveUser,onAuthenticated,request=fetch,now=Date.now}){
    let busy=false,attempts=[];
    return async input=>{
        if(busy)return {status:409,body:{success:false,message:'로그인 처리 중입니다.'}};
        if(!input || typeof input.userId!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.userId.trim())
            || typeof input.password!=='string' || !input.password || input.password.length>256)
            return {status:400,body:{success:false,message:'개발 머신 계정과 비밀번호를 입력해 주세요.'}};
        attempts=attempts.filter(at=>now()-at<60000);
        if(attempts.length>=10)return {status:429,body:{success:false,message:'1분 후 다시 시도해 주세요.'}};
        attempts.push(now());busy=true;
        try{
            const userId=input.userId.trim();
            const response=await request(LOGIN_URL,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({userId,password:input.password}),signal:AbortSignal.timeout(15000)});
            if([401,403].includes(response.status))return {status:401,body:{success:false,message:'아이디 또는 비밀번호가 올바르지 않습니다.'}};
            if(!response.ok)throw Error('LOGIN_FAILED');
            const data=await response.json();
            if(data.success!==true || data.user?.userId!==userId || typeof data.machineToken!=='string'
                || data.machineToken.length>4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(data.machineToken))throw Error('INVALID_LOGIN_RESPONSE');
            const user={...data.user,machineToken:data.machineToken};
            delete user.password;delete user.passwordHash;
            await saveUser(user);
            onAuthenticated();
            return {status:200,body:{success:true,userId,message:'로그인 완료. 인증서 확인과 MQTT 연결을 진행합니다.'}};
        }catch{return {status:502,body:{success:false,message:'개발 로그인 또는 설정 저장을 완료하지 못했습니다.'}};}
        finally{busy=false;}
    };
}
module.exports={createDevelopmentLogin};
