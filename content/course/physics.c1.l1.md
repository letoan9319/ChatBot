## Vị trí và độ dời

Vị trí của chất điểm được xác định bởi **vectơ vị trí** $\vec{r}(t) = x(t)\,\vec{i} + y(t)\,\vec{j} + z(t)\,\vec{k}$ trong một hệ quy chiếu đã chọn.

- **Độ dời** trong khoảng $[t_1, t_2]$: $\Delta \vec{r} = \vec{r}(t_2) - \vec{r}(t_1)$, là vectơ nối vị trí đầu với vị trí cuối.
- **Quãng đường** là độ dài thực tế của đường đi, luôn lớn hơn hoặc bằng độ lớn độ dời. Hai đại lượng chỉ bằng nhau khi vật đi thẳng và không đổi chiều.

## Vận tốc

- **Vận tốc trung bình**: $\vec{v}_{tb} = \dfrac{\Delta \vec{r}}{\Delta t}$, cùng hướng với độ dời.
- **Vận tốc tức thời**: $\vec{v} = \dfrac{d\vec{r}}{dt}$, có phương tiếp tuyến với quỹ đạo.
- **Tốc độ** là độ lớn của vận tốc tức thời: $v = |\vec{v}| = \sqrt{v_x^2 + v_y^2 + v_z^2}$.

Phân biệt: **tốc độ trung bình** bằng quãng đường chia thời gian, còn **độ lớn vận tốc trung bình** bằng độ lớn độ dời chia thời gian.

## Gia tốc

- **Gia tốc trung bình**: $\vec{a}_{tb} = \dfrac{\Delta \vec{v}}{\Delta t}$.
- **Gia tốc tức thời**: $\vec{a} = \dfrac{d\vec{v}}{dt} = \dfrac{d^2\vec{r}}{dt^2}$.

Đơn vị SI: vị trí (m), vận tốc (m/s), gia tốc (m/s²).

## Ví dụ 1: chuyển động một chiều

Một chất điểm có phương trình $x(t) = 2t^3 - 3t^2 + 4$ (m, s).

1. Vận tốc: $v(t) = \dfrac{dx}{dt} = 6t^2 - 6t$. Tại $t = 2$ s: $v = 24 - 12 = 12$ m/s.
2. Gia tốc: $a(t) = \dfrac{dv}{dt} = 12t - 6$. Tại $t = 2$ s: $a = 18$ m/s².
3. Vận tốc trung bình từ $t = 0$ đến $t = 2$ s: $x(0) = 4$ m, $x(2) = 16 - 12 + 4 = 8$ m, nên $v_{tb} = \dfrac{8 - 4}{2} = 2$ m/s.

Vận tốc tức thời ($12$ m/s) và vận tốc trung bình ($2$ m/s) có thể khác nhau rất nhiều.

## Ví dụ 2: chuyển động trong mặt phẳng

Cho $\vec{r}(t) = 3t\,\vec{i} + (4t - t^2)\,\vec{j}$ (m, s).

- $\vec{v}(t) = 3\,\vec{i} + (4 - 2t)\,\vec{j}$; tại $t = 1$ s: $\vec{v} = 3\,\vec{i} + 2\,\vec{j}$, tốc độ $v = \sqrt{9 + 4} = \sqrt{13} \approx 3{,}61$ m/s.
- $\vec{a}(t) = -2\,\vec{j}$: gia tốc không đổi, hướng theo chiều âm trục $Oy$.

## Bài toán ngược: từ gia tốc tìm vận tốc và vị trí

Lấy tích phân và dùng điều kiện ban đầu để xác định hằng số:

$$v(t) = v_0 + \int_0^t a(\tau)\,d\tau, \qquad x(t) = x_0 + \int_0^t v(\tau)\,d\tau.$$

**Ví dụ 3.** Cho $a(t) = 6t$ (m/s²), $v(0) = 2$ m/s, $x(0) = 0$. Khi đó $v(t) = 3t^2 + 2$ và $x(t) = t^3 + 2t$.

## Lỗi thường gặp

- Nhầm tốc độ trung bình với độ lớn vận tốc trung bình khi vật đổi hướng.
- Quên hằng số tích phân (vận tốc, vị trí ban đầu) khi đi từ gia tốc ngược về vị trí.
- Lấy đạo hàm của tốc độ $|\vec{v}|$ thay cho đạo hàm của vectơ vận tốc khi tính gia tốc trong chuyển động cong.

## Tóm tắt

- $\vec{v} = \dfrac{d\vec{r}}{dt}$, $\vec{a} = \dfrac{d\vec{v}}{dt}$: lấy đạo hàm để đi từ vị trí tới gia tốc.
- Lấy tích phân kèm điều kiện ban đầu để đi ngược lại.
- Độ dời khác quãng đường; vận tốc trung bình khác tốc độ trung bình.

## Câu hỏi kiểm tra

Câu 1: Chất điểm có $x(t) = t^2 - 4t + 3$ (m, s). Vận tốc tại $t = 3$ s là bao nhiêu?
A. $0$ m/s
B. $6$ m/s
C. $2$ m/s
D. $-4$ m/s
Đáp án: C
Giải thích: $v(t) = 2t - 4$, nên $v(3) = 6 - 4 = 2$ m/s.

Câu 2: Chất điểm có $x(t) = 5t^2$ (m, s). Vận tốc trung bình từ $t = 1$ s đến $t = 3$ s là bao nhiêu?
A. $20$ m/s
B. $10$ m/s
C. $30$ m/s
D. $40$ m/s
Đáp án: A
Giải thích: $x(3) = 45$ m, $x(1) = 5$ m, nên $v_{tb} = \dfrac{45 - 5}{3 - 1} = 20$ m/s.

Câu 3: Vận tốc của vật là $v(t) = 4t^3$ (m/s). Gia tốc tại $t = 1$ s là bao nhiêu?
A. $4$ m/s²
B. $3$ m/s²
C. $1$ m/s²
D. $12$ m/s²
Đáp án: D
Giải thích: $a(t) = \dfrac{dv}{dt} = 12t^2$, nên $a(1) = 12$ m/s².

Câu 4: Một người đi 3 m về phía đông rồi 4 m về phía bắc trong 2 s. Độ lớn vận tốc trung bình là bao nhiêu?
A. $3{,}5$ m/s
B. $5$ m/s
C. $2{,}5$ m/s
D. $7$ m/s
Đáp án: C
Giải thích: Độ dời có độ lớn $\sqrt{3^2 + 4^2} = 5$ m, nên $|\vec{v}_{tb}| = 5 / 2 = 2{,}5$ m/s. Đáp án $3{,}5$ m/s là tốc độ trung bình (quãng đường 7 m).
