## Ý tưởng chính: tách chuyển động theo hai trục

Khi bỏ qua sức cản không khí, vật ném chỉ chịu gia tốc trọng trường $\vec{g}$ hướng thẳng đứng xuống. Chọn trục $Ox$ nằm ngang, $Oy$ thẳng đứng hướng lên. Chuyển động được tách thành:

- Theo $Ox$: **thẳng đều**, vì không có gia tốc ngang.
- Theo $Oy$: **biến đổi đều** với gia tốc $-g$.

## Ném xiên

Ném từ gốc tọa độ với vận tốc đầu $v_0$ hợp với phương ngang góc $\alpha$:

$$v_{0x} = v_0 \cos\alpha, \qquad v_{0y} = v_0 \sin\alpha$$

$$x = v_0 \cos\alpha \cdot t, \qquad y = v_0 \sin\alpha \cdot t - \frac{1}{2} g t^2$$

Khử $t$ được phương trình quỹ đạo là một **parabol**:

$$y = x \tan\alpha - \frac{g\,x^2}{2 v_0^2 \cos^2\alpha}.$$

Khi điểm rơi cùng độ cao với điểm ném:

- Thời gian bay: $T = \dfrac{2 v_0 \sin\alpha}{g}$
- Độ cao cực đại: $H = \dfrac{v_0^2 \sin^2\alpha}{2g}$
- Tầm xa: $L = \dfrac{v_0^2 \sin 2\alpha}{g}$, lớn nhất khi $\alpha = 45^\circ$.

Tại đỉnh quỹ đạo $v_y = 0$, nên vận tốc nằm ngang và bằng $v_0 \cos\alpha$, **không bằng 0**.

## Ví dụ 1

Ném vật với $v_0 = 20$ m/s, $\alpha = 30^\circ$, lấy $g = 10$ m/s².

- $T = \dfrac{2 \cdot 20 \cdot 0{,}5}{10} = 2$ s
- $H = \dfrac{400 \cdot 0{,}25}{20} = 5$ m
- $L = \dfrac{400 \cdot \sin 60^\circ}{10} = 40 \cdot 0{,}866 \approx 34{,}6$ m

## Ném ngang

Ném theo phương ngang với $v_0$ từ độ cao $h$: theo phương đứng vật rơi tự do, nên

$$t = \sqrt{\frac{2h}{g}}, \qquad L = v_0 t.$$

**Ví dụ 2.** $h = 20$ m, $v_0 = 15$ m/s, $g = 10$ m/s²: $t = \sqrt{4} = 2$ s, tầm xa $L = 30$ m.

## Gia tốc tiếp tuyến và gia tốc pháp tuyến

Trong chuyển động cong, gia tốc được phân tích thành hai thành phần:

- **Gia tốc tiếp tuyến** $a_t = \dfrac{dv}{dt}$: làm thay đổi **độ lớn** vận tốc, cùng phương với vận tốc.
- **Gia tốc pháp tuyến (hướng tâm)** $a_n = \dfrac{v^2}{R}$: làm thay đổi **hướng** vận tốc, hướng vào tâm cong; $R$ là bán kính cong của quỹ đạo.

$$a = \sqrt{a_t^2 + a_n^2}.$$

Chuyển động tròn đều có $a_t = 0$ và $a = a_n = \dfrac{v^2}{R} = \omega^2 R$, với $\omega$ là tốc độ góc.

**Ví dụ 3.** Xe chạy trên đoạn đường cong bán kính $R = 50$ m, tại thời điểm xét có $v = 10$ m/s và đang tăng tốc với $a_t = 2$ m/s². Khi đó $a_n = \dfrac{100}{50} = 2$ m/s² và $a = \sqrt{2^2 + 2^2} = 2\sqrt{2} \approx 2{,}83$ m/s².

## Lỗi thường gặp

- Dùng $v_0$ thay vì $v_0 \sin\alpha$ khi tính thời gian bay hoặc độ cao cực đại.
- Cho rằng vận tốc tại đỉnh quỹ đạo bằng $0$.
- Nhầm $\sin 2\alpha$ với $2\sin\alpha$ trong công thức tầm xa.
- Bỏ quên gia tốc hướng tâm: vật chuyển động tròn với tốc độ không đổi vẫn có gia tốc.

## Tóm tắt

- Tách chuyển động: ngang thẳng đều, đứng biến đổi đều với gia tốc $-g$.
- Ném xiên: $T = \frac{2v_0\sin\alpha}{g}$, $H = \frac{v_0^2\sin^2\alpha}{2g}$, $L = \frac{v_0^2\sin2\alpha}{g}$.
- Gia tốc trong chuyển động cong gồm $a_t$ (đổi độ lớn) và $a_n = \frac{v^2}{R}$ (đổi hướng).

## Câu hỏi kiểm tra

Câu 1: Ném xiên từ mặt đất với cùng $v_0$, bỏ qua sức cản. Góc ném nào cho tầm xa lớn nhất?
A. $30^\circ$
B. $60^\circ$
C. $90^\circ$
D. $45^\circ$
Đáp án: D
Giải thích: $L = \dfrac{v_0^2 \sin 2\alpha}{g}$ lớn nhất khi $\sin 2\alpha = 1$, tức $\alpha = 45^\circ$.

Câu 2: Tại đỉnh quỹ đạo của vật ném xiên, vận tốc của vật như thế nào?
A. Bằng $v_0 \cos\alpha$ và nằm ngang
B. Bằng $0$
C. Bằng $v_0 \sin\alpha$
D. Bằng $v_0$
Đáp án: A
Giải thích: Tại đỉnh $v_y = 0$, còn thành phần ngang không đổi bằng $v_0 \cos\alpha$.

Câu 3: Ném ngang một vật từ độ cao $5$ m với $v_0 = 8$ m/s, lấy $g = 10$ m/s². Tầm xa là bao nhiêu?
A. $4$ m
B. $10$ m
C. $8$ m
D. $16$ m
Đáp án: C
Giải thích: $t = \sqrt{\dfrac{2 \cdot 5}{10}} = 1$ s, nên $L = v_0 t = 8$ m.

Câu 4: Chất điểm chuyển động tròn đều trên đường tròn bán kính $2$ m với tốc độ $4$ m/s. Độ lớn gia tốc là bao nhiêu?
A. $8$ m/s²
B. $2$ m/s²
C. $16$ m/s²
D. $0$ m/s²
Đáp án: A
Giải thích: Tròn đều nên chỉ có gia tốc hướng tâm $a_n = \dfrac{v^2}{R} = \dfrac{16}{2} = 8$ m/s².
