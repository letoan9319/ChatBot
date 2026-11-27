## Ma trận khả nghịch

Ma trận vuông $A$ cấp $n$ gọi là **khả nghịch** nếu tồn tại ma trận $B$ cùng cấp sao cho

$$AB = BA = I_n.$$

Khi đó $B$ là duy nhất, gọi là **ma trận nghịch đảo** của $A$, ký hiệu $A^{-1}$. Chỉ ma trận vuông mới có thể khả nghịch, nhưng không phải ma trận vuông nào cũng khả nghịch.

Điều kiện: $A$ khả nghịch khi và chỉ khi $\det A \neq 0$ (định thức sẽ học ở chương 2), tương đương hạng của $A$ bằng $n$.

## Công thức cho ma trận cấp 2

Với $A = \begin{pmatrix} a & b \\ c & d \end{pmatrix}$ và $ad - bc \neq 0$:

$$A^{-1} = \frac{1}{ad - bc} \begin{pmatrix} d & -b \\ -c & a \end{pmatrix}.$$

Nhớ nhanh: đổi chỗ hai phần tử trên đường chéo chính, đổi dấu hai phần tử còn lại, rồi chia cho $ad - bc$.

**Ví dụ 1.** $A = \begin{pmatrix} 2 & 1 \\ 5 & 3 \end{pmatrix}$ có $ad - bc = 6 - 5 = 1$, nên

$$A^{-1} = \begin{pmatrix} 3 & -1 \\ -5 & 2 \end{pmatrix}.$$

Kiểm tra: $AA^{-1} = \begin{pmatrix} 6 - 5 & -2 + 2 \\ 15 - 15 & -5 + 6 \end{pmatrix} = I_2$.

## Tính chất

Nếu $A$, $B$ khả nghịch cùng cấp và $k \neq 0$ thì:

- $(A^{-1})^{-1} = A$
- $(AB)^{-1} = B^{-1} A^{-1}$ (đảo thứ tự)
- $(A^T)^{-1} = (A^{-1})^T$
- $(kA)^{-1} = \dfrac{1}{k} A^{-1}$

## Phép biến đổi sơ cấp trên hàng

Có ba loại phép biến đổi sơ cấp:

1. Đổi chỗ hai hàng: $R_i \leftrightarrow R_j$.
2. Nhân một hàng với số **khác 0**: $R_i \to kR_i$, $k \neq 0$.
3. Cộng vào một hàng bội của hàng khác: $R_i \to R_i + kR_j$.

## Tìm nghịch đảo bằng phương pháp Gauss–Jordan

Lập ma trận mở rộng $[A \mid I]$ rồi dùng biến đổi sơ cấp **trên hàng** để đưa phần bên trái về $I$:

$$[A \mid I] \longrightarrow [I \mid A^{-1}].$$

Nếu trong quá trình biến đổi phần bên trái xuất hiện một hàng toàn số $0$ thì $A$ không khả nghịch.

**Ví dụ 2.** Tìm nghịch đảo của $A = \begin{pmatrix} 1 & 2 & 0 \\ 0 & 1 & 0 \\ 2 & 0 & 1 \end{pmatrix}$.

$$\left(\begin{array}{ccc|ccc} 1 & 2 & 0 & 1 & 0 & 0 \\ 0 & 1 & 0 & 0 & 1 & 0 \\ 2 & 0 & 1 & 0 & 0 & 1 \end{array}\right) \xrightarrow{R_3 - 2R_1} \left(\begin{array}{ccc|ccc} 1 & 2 & 0 & 1 & 0 & 0 \\ 0 & 1 & 0 & 0 & 1 & 0 \\ 0 & -4 & 1 & -2 & 0 & 1 \end{array}\right)$$

$$\xrightarrow{R_3 + 4R_2} \left(\begin{array}{ccc|ccc} 1 & 2 & 0 & 1 & 0 & 0 \\ 0 & 1 & 0 & 0 & 1 & 0 \\ 0 & 0 & 1 & -2 & 4 & 1 \end{array}\right) \xrightarrow{R_1 - 2R_2} \left(\begin{array}{ccc|ccc} 1 & 0 & 0 & 1 & -2 & 0 \\ 0 & 1 & 0 & 0 & 1 & 0 \\ 0 & 0 & 1 & -2 & 4 & 1 \end{array}\right)$$

Vậy

$$A^{-1} = \begin{pmatrix} 1 & -2 & 0 \\ 0 & 1 & 0 \\ -2 & 4 & 1 \end{pmatrix}.$$

Luôn kiểm tra lại bằng cách nhân $AA^{-1}$ và so với $I_3$.

## Ứng dụng: giải phương trình ma trận

Nếu $A$ khả nghịch thì phương trình $AX = B$ có nghiệm duy nhất $X = A^{-1}B$; phương trình $XA = B$ có nghiệm $X = BA^{-1}$. Chú ý vị trí của $A^{-1}$ vì phép nhân không giao hoán.

## Lỗi thường gặp

- Trộn biến đổi hàng và biến đổi cột trong cùng một lần Gauss–Jordan.
- Nhân một hàng với $0$: đây không phải biến đổi sơ cấp và làm mất thông tin.
- Viết $(AB)^{-1} = A^{-1}B^{-1}$; đúng phải là $B^{-1}A^{-1}$.
- Giải $AX = B$ thành $X = BA^{-1}$ (sai phía).

## Tóm tắt

- $A^{-1}$ thỏa $AA^{-1} = A^{-1}A = I$, tồn tại khi $\det A \neq 0$.
- Cấp 2: dùng công thức $\frac{1}{ad - bc}\begin{pmatrix} d & -b \\ -c & a \end{pmatrix}$.
- Cấp cao hơn: Gauss–Jordan $[A \mid I] \to [I \mid A^{-1}]$.

## Câu hỏi kiểm tra

Câu 1: Ma trận nào sau đây **không** khả nghịch?
A. $\begin{pmatrix} 1 & 0 \\ 0 & 2 \end{pmatrix}$
B. $\begin{pmatrix} 2 & 1 \\ 1 & 1 \end{pmatrix}$
C. $\begin{pmatrix} 1 & 2 \\ 2 & 4 \end{pmatrix}$
D. $\begin{pmatrix} 0 & 1 \\ 1 & 0 \end{pmatrix}$
Đáp án: C
Giải thích: $ad - bc = 1 \cdot 4 - 2 \cdot 2 = 0$; hàng 2 gấp đôi hàng 1. Các ma trận còn lại có $ad - bc$ lần lượt bằng $2$, $1$, $-1$.

Câu 2: Nghịch đảo của $\begin{pmatrix} 2 & 1 \\ 1 & 1 \end{pmatrix}$ là ma trận nào?
A. $\begin{pmatrix} 2 & -1 \\ -1 & 1 \end{pmatrix}$
B. $\begin{pmatrix} 1 & 1 \\ 1 & 2 \end{pmatrix}$
C. $\begin{pmatrix} -1 & 1 \\ 1 & -2 \end{pmatrix}$
D. $\begin{pmatrix} 1 & -1 \\ -1 & 2 \end{pmatrix}$
Đáp án: D
Giải thích: $ad - bc = 2 - 1 = 1$. Đổi chỗ hai phần tử chéo chính và đổi dấu hai phần tử còn lại: $\begin{pmatrix} 1 & -1 \\ -1 & 2 \end{pmatrix}$.

Câu 3: Với $A$, $B$ khả nghịch cùng cấp, $(AB)^{-1}$ bằng gì?
A. $A^{-1}B^{-1}$
B. $B^{-1}A^{-1}$
C. $A^T B^T$
D. $BA$
Đáp án: B
Giải thích: $(AB)(B^{-1}A^{-1}) = A(BB^{-1})A^{-1} = AA^{-1} = I$, nên nghịch đảo của tích đảo thứ tự.

Câu 4: Phép nào **không** phải phép biến đổi sơ cấp trên hàng?
A. Nhân một hàng với $0$
B. Đổi chỗ hai hàng
C. Cộng 3 lần hàng 1 vào hàng 2
D. Nhân một hàng với $-2$
Đáp án: A
Giải thích: Phép nhân hàng chỉ hợp lệ với số khác $0$; nhân với $0$ làm mất thông tin và có thể biến ma trận khả nghịch thành không khả nghịch.
