package io.github.hannsraaz.notepilot;

import android.graphics.*;
import android.view.View;

final class Symbol extends View {
    final String name;
    final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
    Symbol(Screen s,String name){
        super(s);this.name=name;
        pen.setStyle(Paint.Style.STROKE);
        pen.setStrokeCap(Paint.Cap.ROUND);pen.setStrokeJoin(Paint.Join.ROUND);
        pen.setColor(name.equals("logo")?s.accent:s.ink);
        pen.setStrokeWidth(name.equals("logo")?2.2f:1.65f);
    }
    @Override protected void onMeasure(int w,int h){
        int size=((Screen)getContext()).dp(44);
        setMeasuredDimension(resolveSize(size,w),resolveSize(size,h));
    }
    void line(Canvas c,float... pts){
        Path p=new Path();p.moveTo(pts[0],pts[1]);
        for(int i=2;i<pts.length;i+=2)p.lineTo(pts[i],pts[i+1]);c.drawPath(p,pen);
    }
    @Override protected void onDraw(Canvas c){
        int size=((Screen)getContext()).dp(name.equals("logo")?24:19);
        c.translate((getWidth()-size)/2f,(getHeight()-size)/2f);c.scale(size/24f,size/24f);
        switch(name){
        case "logo":line(c,1,7,12,1,23,7,12,13,1,7);line(c,1,12,12,18,23,12);line(c,1,17,12,23,23,17);break;
        case "file":line(c,5,2,14,2,20,8,20,22,5,22,5,2);line(c,14,2,14,8,20,8);break;
        case "download":line(c,12,3,12,15);line(c,7,10,12,15,17,10);line(c,3,16,3,21,21,21,21,16);break;
        case "menu":for(int y=5;y<=19;y+=7)line(c,3,y,21,y);break;
        case "terms":for(int i=0;i<4;i++){int x=3+10*(i%2),y=3+10*(i/2);c.drawRoundRect(x,y,x+7,y+7,2,2,pen);}break;
        case "library":line(c,4,4,4,20);line(c,9,4,9,20);line(c,14,4,20,20);break;
        case "upload":line(c,12,16,12,3);line(c,7,8,12,3,17,8);line(c,3,16,3,21,21,21,21,16);break;
        case "branch":line(c,6,6,6,18);line(c,6,13,18,8,18,6);c.drawCircle(6,4,2,pen);c.drawCircle(6,20,2,pen);c.drawCircle(18,4,2,pen);break;
        case "bookmark":line(c,5,3,19,3,19,21,12,16,5,21,5,3);break;
        case "refresh":c.drawArc(3,3,21,21,-38,298,false,pen);line(c,20,3,20,8,15,8);break;
        case "glass":c.drawCircle(9,12,7,pen);c.drawCircle(15,12,7,pen);break;
        case "theme":
            if(!((Screen)getContext()).dark){
                Path moon=new Path();
                moon.moveTo(10,3);moon.cubicTo(5,16,18,17,21,14);moon.cubicTo(16,27,-3,13,10,3);
                c.drawPath(moon,pen);break;
            }
            c.drawCircle(12,12,5,pen);for(int i=0;i<8;i++){line(c,12,1,12,3);c.rotate(45,12,12);}break;
        case "search":c.drawCircle(10,10,6,pen);line(c,15,15,21,21);break;
        case "account":c.drawCircle(12,7,4,pen);c.drawArc(4,14,20,26,180,180,false,pen);break;
        }
    }
}
