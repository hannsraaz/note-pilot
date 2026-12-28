using System;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

partial class Pilot {
    public class PairResult {
        public string code {get;set;}
        public string device {get;set;}
        public string status {get;set;}
        public int expiresIn {get;set;}
        public SessionData session {get;set;}
    }
    const string PairRoute="/api/auth/windows/";
    CancellationTokenSource approval;

    Button GoogleButton(){
        var content=new StackPanel{Orientation=Orientation.Horizontal};
        content.Children.Add(new Image{Source=Picture("google"),Width=20,Height=20,Margin=new Thickness(0,0,10,0)});
        content.Children.Add(new TextBlock{Text="Continue with Google",VerticalAlignment=VerticalAlignment.Center});
        var button=new Button{Content=content,Margin=new Thickness(0,0,0,8)};
        System.Windows.Automation.AutomationProperties.SetName(button,"Continue with Google");
        button.Click+=async delegate{if(!accountBusy)await BeginApproval();};
        return button;
    }

    void CancelApproval(){
        var running=approval;
        approval=null;
        if(running!=null)running.Cancel();
    }

    async Task BeginApproval(){
        CancelApproval();
        var current=new CancellationTokenSource();
        approval=current;
        accountBody.Children.Clear();
        accountBody.MaxWidth=470;
        accountBody.Children.Add(ModalHeader("Continue with Google","Approve this PC in NotePilot for Android."));
        var code=new TextBlock{Text="Getting code…",FontSize=29,FontWeight=FontWeights.SemiBold,
            TextAlignment=TextAlignment.Center,Margin=new Thickness(0,18,0,18)};
        code.SetResourceReference(TextBlock.ForegroundProperty,"Accent");
        accountBody.Children.Add(code);
        accountBody.Children.Add(MutedText("1. Open NotePilot on your Android phone and tap the profile icon.",15));
        accountBody.Children.Add(MutedText("2. Tap “Sign in on Windows” and enter the code above.",15));
        accountBody.Children.Add(MutedText("3. Confirm the code and choose your Google account.",15));
        var status=MutedText("Keep this code private. It expires in 3 minutes.",14);
        status.Margin=new Thickness(0,18,0,16);
        accountBody.Children.Add(status);
        var cancel=new Button{Content="Back to sign in"};
        cancel.Click+=delegate{RenderAuth(false);};
        accountBody.Children.Add(cancel);
        PairResult start=null;
        bool collected=false;
        try{
            start=await ApiAsync<PairResult>("POST",PairRoute+"start",new{});
            current.Token.ThrowIfCancellationRequested();
            if(start==null || start.code==null || start.code.Length!=10 || String.IsNullOrEmpty(start.device))
                throw new InvalidOperationException();
            code.Text=start.code.Insert(5,"  ");
            var deadline=DateTime.UtcNow.AddSeconds(Math.Min(180,start.expiresIn));
            while(DateTime.UtcNow<deadline){
                await Task.Delay(6000,current.Token);
                var result=await ApiAsync<PairResult>("POST",PairRoute+"poll",new{start.code,start.device});
                current.Token.ThrowIfCancellationRequested();
                if(result.status=="pending"){
                    int seconds=Math.Max(0,(int)(deadline-DateTime.UtcNow).TotalSeconds);
                    status.Text="Waiting for approval · "+seconds+" seconds left";
                    continue;
                }
                var data=result.session;
                if(result.status!="approved" || data==null || data.user==null ||
                   String.IsNullOrEmpty(data.token) || String.IsNullOrEmpty(data.user.email))break;
                collected=true;
                // Never silently switch the PC to an unexpected account.
                accountBody.Children.Clear();
                accountBody.Children.Add(ModalHeader("Confirm your account","Only continue if this is your Google account."));
                accountBody.Children.Add(HeadingText(data.user.email,18));
                var confirm=new Button{Content="Sign in on this PC",Style=(Style)window.Resources["Primary"],Margin=new Thickness(0,18,0,8)};
                confirm.Click+=async delegate{
                    if(!confirm.IsEnabled)return;
                    confirm.IsEnabled=false;
                    await AcceptLogin(data);
                };
                accountBody.Children.Add(confirm);
                accountBody.Children.Add(cancel);
                return;
            }
            code.Text="Code expired";
            status.Text="Go back and select Continue with Google for a new code.";
        }catch(OperationCanceledException){
            if(!current.IsCancellationRequested)code.Text="Request timed out";
            // Closed or switched back to email.
        }catch(Exception){
            code.Text="Approval ended";
            status.Text="Check your connection and request a new code.";
        }finally{
            if(approval==current)approval=null;
            current.Dispose();
            if(!collected && start!=null && !String.IsNullOrEmpty(start.device)){
                Abandon(start);
            }
        }
    }

    async void Abandon(PairResult start){
        try{await ApiAsync<PairResult>("POST",PairRoute+"cancel",new{start.code,start.device});}
        catch(Exception){ /* Server also expires abandoned requests. */ }
    }

    async Task AcceptLogin(SessionData data){
        SaveSession(data);
        marks.Clear();
        if(pendingView=="upload"){
            await SyncMarks(data.user);
            if(session==data && accountOverlay.Visibility==Visibility.Visible)RenderUpload();
        }else RenderDashboard();
    }
}
